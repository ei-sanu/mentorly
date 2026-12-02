import { NextFunction, Request, Response } from 'express';
import { UserModel } from '../database/models';
import { UnauthorizedException, ForbiddenException } from '../common/errors';
import { Logger } from '../common/logger';
import { Role, UserStatus } from '../database/schemas/user.schema';
import * as jwt from 'jsonwebtoken';
import jwksRsa = require('jwks-rsa');
import { globalEventBus } from '../common/event-bus';

const logger = new Logger('ClerkAuthGuard');
const userModel = UserModel;

/**
 * (2026-12-01) The platform owner's email. It is used for exactly one
 * thing: a provisioning-time bootstrap (see the !user branch in
 * authenticate()) that makes the owner's FIRST account an ADMIN when
 * no role was explicitly selected. It must never rewrite an existing
 * account — see the Part 1 fix note in authenticate().
 */
const OWNER_ADMIN_EMAIL = 'someshranjanbiswal13678@gmail.com';

let jwksClientInstance: jwksRsa.JwksClient | null = null;
{
  const jwksUri = process.env.CLERK_JWKS_URL;
  if (jwksUri && jwksUri.startsWith('http')) {
    jwksClientInstance = jwksRsa({
      jwksUri,
      cache: true,
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
  }
}

/**
 * Port of the old ClerkAuthGuard: verifies the Clerk Bearer token (or the
 * local mock tokens), resolves/creates the MongoDB user, and attaches it
 * to the request as (req as any).user.
 */
async function authenticate(request: any): Promise<void> {
const authHeader = request.headers.authorization;

if (!authHeader || !authHeader.startsWith('Bearer ')) {
  throw new UnauthorizedException('Missing or invalid Authorization header');
}

const token = authHeader.split(' ')[1];

try {
  let clerkUserId: string;
  let email: string;
  let firstName = 'User';
  let lastName = '';
  let clerkRole: string | undefined;

  // Handle local mock authentication tokens
  if (token.startsWith('mock_token_') || process.env.NODE_ENV === 'test') {
    const rawToken = token.replace('mock_token_', '');
    
    if (rawToken.includes('_role')) {
      const parts = rawToken.split('_role');
      const emailPart = parts[0];
      clerkUserId = `mock_user_${emailPart}`;
      email = emailPart;
      
      const namePart = emailPart.split('@')[0];
      const nameParts = namePart.split('.');
      firstName = nameParts[0].charAt(0).toUpperCase() + nameParts[0].slice(1);
      lastName = nameParts[1] ? (nameParts[1].charAt(0).toUpperCase() + nameParts[1].slice(1)) : '';
    } else {
      clerkUserId = rawToken;
      if (clerkUserId === 'student_1') {
        email = 'aarav.sharma@lpu.in';
        firstName = 'Aarav';
        lastName = 'Sharma';
        clerkRole = 'STUDENT';
      } else if (clerkUserId === 'mentor_1') {
        email = 'priya.patel@alumni.lpu.in';
        firstName = 'Priya';
        lastName = 'Patel';
        clerkRole = 'MENTOR';
      } else if (clerkUserId === 'admin_1') {
        email = 'rajesh.kumar@lpu.co.in';
        firstName = 'Rajesh';
        lastName = 'Kumar';
        clerkRole = 'ADMIN';
      } else {
        email = `${clerkUserId}@lpu.in`;
      }
      // Canned mock identities carry their intended role explicitly, so
      // provisioning below never has to guess for them (previously
      // mock_token_mentor_1 / mock_token_admin_1 fell through to the
      // STUDENT default on a fresh database).
    }
  } else {
    // Real Clerk Token verification
    if (!jwksClientInstance) {
      throw new UnauthorizedException('Clerk JWKS Client not configured');
    }

    const decodedToken = jwt.decode(token, { complete: true }) as any;
    if (!decodedToken || !decodedToken.header || !decodedToken.header.kid) {
      throw new UnauthorizedException('Invalid JWT structure');
    }

    const kid = decodedToken.header.kid;
    const key = await jwksClientInstance.getSigningKey(kid);
    const publicKey = key.getPublicKey();

    const verified = jwt.verify(token, publicKey) as any;
    clerkUserId = verified.sub;
    email = verified.email || verified.primary_email_address;
    firstName = verified.first_name || '';
    lastName = verified.last_name || '';

    // Fetch user from Clerk API to extract primary email, actual name, and role metadata
    try {
      const { createClerkClient } = require('@clerk/backend');
      const clerkClient = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
      const clerkUser = await clerkClient.users.getUser(clerkUserId);
      if (clerkUser) {
        if (!email) {
          email = clerkUser.emailAddresses?.find(
            (e: any) => e.id === clerkUser.primaryEmailAddressId
          )?.emailAddress || clerkUser.emailAddresses?.[0]?.emailAddress || '';
        }
        if (!firstName && clerkUser.firstName) firstName = clerkUser.firstName;
        if (!lastName && clerkUser.lastName) lastName = clerkUser.lastName;
        if (clerkUser.unsafeMetadata?.role) {
          clerkRole = clerkUser.unsafeMetadata.role as string;
        }
      }
    } catch (sdkError) {
      logger.error(`Clerk Backend SDK User retrieval failed: ${sdkError.message}`);
    }

    // Safety fallback to ensure email is not empty (required & unique in MongoDB schema)
    if (!email) {
      email = `${clerkUserId}@placeholder.lpu.in`;
    }
  }

  // Safety fallback to ensure name fields are never empty (required in MongoDB schema)
  if (!firstName || firstName.trim() === '') {
    firstName = 'User';
  }
  if (!lastName || lastName.trim() === '') {
    lastName = 'Member';
  }

  // Resolve database user by clerkUserId or email to prevent duplicate key errors
  let user = await userModel.findOne({
    $or: [{ clerkUserId }, { email }]
  }).lean();

  if (!user) {
    // ── Provisioning — the ONLY place a brand-new user is created ──
    //
    // No role signal at all (e.g. first-time OAuth sign-in, where the
    // user never chose a role) provisions as PENDING — "no role chosen
    // yet" — NEVER as a silent STUDENT. The onboarding role gate asks
    // the user, and submitOnboarding writes the chosen role. This
    // branch only runs for brand-new accounts; existing users keep
    // their stored roles untouched.
    let initialRole = Role.PENDING;
    if (clerkRole === 'MENTOR' || clerkRole === 'mentor') {
      initialRole = Role.MENTOR;
    } else if (clerkRole === 'ADMIN' || clerkRole === 'admin') {
      initialRole = Role.ADMIN;
    } else if (clerkRole === 'ALUMNI_OFFICER' || clerkRole === 'alumni_officer') {
      initialRole = Role.ALUMNI_OFFICER;
    } else if (clerkRole === 'PLACEMENT_OFFICER' || clerkRole === 'placement_officer') {
      initialRole = Role.PLACEMENT_OFFICER;
    } else if (token.includes('_roleMENTOR')) {
      initialRole = Role.MENTOR;
    } else if (token.includes('_roleADMIN')) {
      initialRole = Role.ADMIN;
    } else if (token.includes('_roleALUMNI_OFFICER')) {
      initialRole = Role.ALUMNI_OFFICER;
    } else if (token.includes('_rolePLACEMENT_OFFICER')) {
      initialRole = Role.PLACEMENT_OFFICER;
    }

    // (2026-12-01, Part 1 fix) Owner bootstrap — SCOPED to this
    // provisioning branch and to accounts that selected NO role.
    //
    // The bug this fixes: a hard-coded block for the owner's email ran
    // on EVERY authenticated request and, for an existing account,
    // rewrote `role` to ADMIN and `onboardingStatus` to APPROVED —
    // silently undoing the role the owner had just chosen at
    // onboarding (submitOnboarding stored STUDENT/MENTOR; the very
    // next request overwrote it, so the account "registered as admin
    // instead of the selected role"). The bootstrap is legitimate as
    // a first-account convenience, so it is kept — but ONLY here:
    //   · the account is brand-new (this !user branch), AND
    //   · no role was explicitly selected (no Clerk unsafeMetadata
    //     role and no mock-token _role marker — STUDENT included:
    //     selecting Student at registration is an explicit choice
    //     the bootstrap must never override).
    // An explicitly selected role always wins; an existing account
    // is never rewritten (see the else-if below).
    const hasExplicitRoleSignal =
      !!clerkRole ||
      /_role(STUDENT|MENTOR|ADMIN|ALUMNI_OFFICER|PLACEMENT_OFFICER)/.test(token);
    const isOwnerBootstrap = email === OWNER_ADMIN_EMAIL && !hasExplicitRoleSignal;
    if (isOwnerBootstrap) {
      initialRole = Role.ADMIN;
    }

    // Save internal user in MongoDB
    const createdUser = new userModel({
      clerkUserId,
      email,
      role: initialRole,
      firstName,
      lastName,
      status: UserStatus.ACTIVE,
      ...(isOwnerBootstrap ? { onboardingStatus: 'APPROVED' } : {}),
    });
    const saved = await createdUser.save();
    user = saved.toObject() as any;
    globalEventBus.emit('dashboard_update', { type: 'USER_REGISTERED', targetRole: initialRole });
  } else if (email === OWNER_ADMIN_EMAIL && user.clerkUserId !== clerkUserId) {
    // Existing owner account, signed in through a different Clerk
    // identity than the one stored (e.g. mock login vs real Clerk):
    // keep ONLY the stored Clerk id in sync. Role and
    // onboardingStatus are NEVER rewritten for an existing account —
    // that overwrite was the Part 1 bug.
    await userModel.updateOne({ _id: user._id }, { clerkUserId });
    user = { ...user, clerkUserId };
  }

  // Attach user to request context (convert _id to standard representation or string for convenience)
  request.user = {
    ...user,
    id: user._id.toString(), // ensure compatibility with user.id references
  };
  logger.debug(`Authenticated ${user.role} ${user.email}`);
  return;
} catch (error) {
  logger.error(`Authentication error: ${error.message}`);
  throw new UnauthorizedException('Authentication failed: ' + error.message);
}
}

/**
 * Paths a role-pending (PENDING) user may reach: everything onboarding
 * needs, and nothing else. /me (read + name/avatar update), the
 * onboarding submit + profile read, and the phone-OTP endpoints the
 * first onboarding step uses. Every other resource route answers 403
 * until the user chooses a role — the frontend sends them to
 * /onboarding, and the backend never silently treats them as a student
 * (or, worse, lets them fall through a service's privileged `else`
 * branch). Public routes (health, password reset) never reach this
 * guard. Existing users are unaffected: no pre-existing account holds
 * role PENDING.
 */
const ONBOARDING_SAFE_PATHS = ['/api/v1/me', '/api/v1/me/onboard', '/api/v1/me/profile'];
const ONBOARDING_SAFE_PREFIX = '/api/v1/verification/phone/';

function isOnboardingSafePath(req: Request): boolean {
  const urlPath = ((req.originalUrl || req.url || '').split('?')[0] as string).replace(/\/$/, '');
  if (ONBOARDING_SAFE_PATHS.includes(urlPath)) return true;
  return urlPath.startsWith(ONBOARDING_SAFE_PREFIX);
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  authenticate(req)
    .then(() => {
      // Role-pending fence — runs AFTER authenticate() resolves, so a
      // 403 here is never rewritten into a 401 by authenticate's catch
      // (a 401 would make the frontend bounce the user to /login as if
      // signed out; a 403 correctly says "signed in, finish onboarding").
      const user = (req as any).user;
      // Ban enforcement (2026-12-01, admin user management) — runs
      // AFTER authenticate() resolves, like the PENDING fence below,
      // so the 403 is never rewritten into a 401 by authenticate's
      // catch. A banned account is stopped on EVERY authenticated
      // route, /me included: the person is signed in, but their
      // account is suspended, and the frontend surfaces this message
      // when the app tries to load their data. Banning deletes
      // nothing; unbanning restores access exactly as it was.
      if (user?.banned) {
        return next(
          new ForbiddenException(
            'Your account has been suspended. Please contact the platform administrator for assistance.',
          ),
        );
      }
      if (user?.role === Role.PENDING && !isOnboardingSafePath(req)) {
        return next(
          new ForbiddenException(
            'Please choose your account type and complete onboarding before using Mentorly.',
          ),
        );
      }
      next();
    })
    .catch(next);
}
