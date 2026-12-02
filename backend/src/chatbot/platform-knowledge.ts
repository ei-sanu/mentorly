/**
 * Platform knowledge for the Mentorly AI chatbot (service-level RAG,
 * 2026-11-20).
 *
 * This is the PLATFORM half of the RAG context: short, curated facts
 * about how Mentorly actually works, written from the real platform
 * (routes, services, and the behaviour verified in the 2026-11-19/20
 * audits). Nothing here is invented — if a feature is not in this
 * file, the chatbot must not claim it exists.
 *
 * Retrieval is keyword-based and live at request time: the chatbot
 * service scores these sections against the user's question and
 * includes only the best-matching ones in the prompt. There is no
 * pre-built index and no copy of user data anywhere in this file.
 */

export interface KnowledgeSection {
  /** Stable id, also used as a source label in tests. */
  id: string;
  title: string;
  /** Lowercase keywords/phrases used to score this section. */
  keywords: string[];
  /** The facts themselves — plain sentences, no markup. */
  text: string;
}

export const PLATFORM_KNOWLEDGE: KnowledgeSection[] = [
  {
    id: 'overview',
    title: 'What Mentorly is',
    // Deliberately narrow: this section is also the fallback when
    // nothing matches, so generic words here ("mentor", "how do",
    // "work") would outrank the topical section on real questions.
    keywords: [
      'mentorly', 'what is', 'about mentorly', 'platform',
      'how does mentorly work', 'what does mentorly do',
      'model', 'what model', 'which model', 'powered by', 'what powers',
      'dashboard', 'what can i do', 'what can i do as',
      'q&a', 'question board', 'ask the alumni', 'alumni network',
      'community questions',
    ],
    text: [
      'Mentorly is an alumni mentorship platform that connects students with verified alumni mentors.',
      'There are five roles: student, mentor, admin, alumni officer, and placement officer.',
      'Students find mentors, send mentorship requests, and meet in mentorships with sessions, goals, and messages.',
      'Mentors are verified alumni who accept requests, run sessions, and guide their mentees.',
      'Admins review verifications and manage the platform; alumni officers review mentor verifications.',
      'Placement officers and admins also run programmes — themed cohorts with a start, shared milestones, and an end — which students join and mentors mentor within.',
      'The Q&A Board is the community\'s shared knowledge: any signed-in member can post a question there, anyone can answer it, the person who asked can mark one answer as the accepted answer, and members can vote answers helpful. You are notified when someone answers your question, and when the person who asked accepts your answer.',
      'You can also ask Mentorly AI in this chat to answer from what the community has shared — for example "ask the alumni network: …" — and it quotes the answer with the name and role of the person who wrote it and the question it belongs to. If nobody on the board has covered something, it says so plainly and offers to post your question to the board; it posts only when you say yes. By chat you can also post a question yourself ("post a question: …"), list the board\'s recent questions, and see your own questions. Answering questions happens on the Q&A Board page, not in chat — long-form answers belong there.',
      'The AI engine behind matching and this chat is Mentorly AI.',
    ].join(' '),
  },
  {
    id: 'onboarding',
    title: 'Signing up, onboarding, and verification status',
    keywords: [
      'onboarding', 'sign up', 'signup', 'register', 'join', 'account',
      'role', 'status', 'approved', 'rejected', 'under review', 'submitted',
      'pending', 'verification', 'verify', 'phone', 'otp', 'document',
      'proof', 'registration number', 'lpu email', 'changes requested',
    ],
    text: [
      'After signing in, a new user chooses a role — student or mentor — and completes onboarding.',
      'Onboarding covers personal details, phone verification by OTP, academic details (school, programme, year of study), and a career profile (skills, target role, industry, career goals).',
      'Mentors also paste a verification document link (a link to a certificate, not a file upload) in onboarding step 4.',
      'The onboarding status moves from NOT_STARTED to IN_PROGRESS to SUBMITTED to UNDER_REVIEW, and then to APPROVED — or REJECTED or CHANGES_REQUESTED if the review team asks for fixes.',
      'Review usually takes 24 to 48 business hours. The Onboarding Status page shows the live status, whether the mobile number is verified, and the registration number on file.',
      'Only an APPROVED account reaches the dashboard; a rejected or changes-requested account is sent to the review page to fix and resubmit.',
      'Your display name comes from your Mentorly profile, not from your Google account.',
    ].join(' '),
  },
  {
    id: 'matching',
    title: 'Finding mentors and AI matching',
    keywords: [
      'find mentor', 'find a mentor', 'mentor', 'recommend', 'match',
      'matching', 'best mentor', 'suggest', 'ai', 'score', 'percent',
      'percentage', 'why this mentor', 'refresh', 'search',
      'roadmap', 'skill roadmap', 'skills roadmap',
    ],
    text: [
      'The Find Mentors page shows AI Recommended Mentors, ranked for your profile.',
      'Ranking starts from a weighted score — skills and career fit, expertise, industry, target role, and availability — and Mentorly AI re-ranks the top mentors and writes the reasons shown under "Why this mentor?".',
      'Each mentor card shows a match percentage; hovering it (or tapping it) explains the number with the per-component breakdown and both sides of the match.',
      'Recommendations are cached for one hour. The Refresh button on Find Mentors fetches fresh recommendations.',
      'While recommendations load, the page shows "Mentorly AI is currently finding the best mentor for you".',
      'Mentor profiles show their role, company, expertise, mentoring areas, and whether they are accepting new mentees; mentors on leave show "On leave until" and cannot receive new requests until they are back.',
      // Truthful (2026-11-30, Programme Slice 7): the skill
      // roadmap is real — generated from the student's own career
      // record, replace-on-regenerate, convertible to real goals,
      // and visible read-only to an actively-mentoring mentor.
      'A student also has a personal skill roadmap (the Roadmap page): Mentorly AI proposes an ordered list of skill milestones built from the student\'s real current skills, target role, target industry, and career goals. Generating again replaces the roadmap with a fresh one. The student can mark items done, and can turn an item into a real goal under one of their mentorships, choosing the mentorship and a target date — with no mentorship, conversion is not available. A mentor can view the roadmap of a student they actively mentor, read-only, inside the mentorship workspace. In this chat a student can ask "show my roadmap" and "mark roadmap item 2 as done"; generating a roadmap happens on the Roadmap page, not in chat.',
    ].join(' '),
  },
  {
    id: 'requests',
    title: 'Mentorship requests',
    keywords: [
      'request', 'requests', 'send request', 'ask', 'apply', 'cancel',
      'accept', 'decline', 'pending', 'my requests',
    ],
    text: [
      'From a mentor profile or Find Mentors, a student sends a mentorship request with a goal (up to 200 characters) and an intro message (up to 1000 characters).',
      'The mentor accepts or declines the request. Accepting it creates an active mentorship; declining it closes the request.',
      'A student can cancel a request while it is still pending, from My Requests.',
      'Requests that are accepted show as "Mentorship Active"; pending ones show as "Request Sent".',
      'You can also manage requests by asking Mentorly AI in this chat — a student can say "send a mentorship request to <mentor name>" and give a goal and an intro message, a mentor can accept or decline a request sent to them, and a student can cancel a request that is still pending. Declining or cancelling in chat always asks for a confirmation first.',
    ].join(' '),
  },
  {
    id: 'mentorships',
    title: 'Mentorships and the workspace',
    keywords: [
      'mentorship', 'mentorships', 'workspace', 'my mentorships',
      'my mentees', 'goals', 'goal', 'feedback', 'overview',
      'my mentor', 'my mentee', 'who is my mentor', 'mentee', 'mentees',
    ],
    text: [
      'An active mentorship has a workspace with Overview, Sessions, Goals, and Feedback tabs, plus Message and Schedule actions.',
      'Both the student and the mentor have their own workspace view of the same mentorship.',
      'The Overview tab shows the next session and the current goal.',
      // Truthful (2026-11-30, Programme Slice 2): the workspace
      // Goals / Feedback screens are now finished — goals and
      // feedback work in the workspace tabs themselves AND by
      // asking in this chat. The knowledge must say exactly that:
      // never claim the screens are placeholders (they are not,
      // any more), never claim chat is the only way.
      'The Goals tab and the Feedback tab in the workspace are finished: in the Goals tab you can add a goal (title, description and target date are all required), track each goal\'s progress, mark a goal complete, and delete a goal (it asks you to confirm first); in the Feedback tab you can give feedback on the mentorship with a rating out of 5 plus optional comments and scores, and read the feedback you have given and received — each person can give feedback on a mentorship once. You can also do all of this by asking Mentorly AI in this chat.',
      'By asking in chat you can add a goal to your mentorship (with a description and a target date), see your goals, update a goal\'s progress, mark a goal complete, delete a goal (it asks you to confirm first), give feedback on your mentorship with a rating out of 5 and an optional comment, and read the feedback you have given and received. For example: "add a goal to my mentorship with <name>", "mark my goal as complete", or "give feedback for my mentorship with <name>: 5 stars".',
    ].join(' '),
  },
  {
    id: 'sessions',
    title: 'Sessions and scheduling',
    keywords: [
      'session', 'sessions', 'schedule', 'scheduling', 'meeting',
      'meet', 'book', 'appointment', 'join', 'call', 'next session',
      'reschedule', 'cancel session', 'talk', 'talks', 'rsvp',
      'group session', 'alumni talk', 'live room', 'talk summary',
      'brief', 'session brief',
      'wrap-up', 'wrap up', 'scorecard', 'mock interview',
    ],
    text: [
      'A student can request a session by proposing a date and time; the mentor approves or declines it.',
      'Only approved sessions (status SCHEDULED) are confirmed and show a Join meeting link. A session request that is still awaiting the mentor is not a confirmed session and never appears as one.',
      'The mentor can also schedule a session directly, including from inside a chat.',
      'Meetings use a real meeting link the mentor pastes in (for example a Google Meet link). Mentorly does not generate meeting links, and a session without a link shows "No meeting link yet".',
      'Sessions live in the workspace Sessions tab and in the chat "Upcoming meetings" card.',
      'You can also do this by asking Mentorly AI in this chat — "schedule a session with my mentor on Friday at 5 pm about interview prep" sends a session request as a student or books the session directly as a mentor, mentors can approve or decline session requests, either side can cancel their own session, and a mentor can set the meeting link by pasting a real link (the AI never creates one). Cancelling or declining in chat always asks for a confirmation first.',
      // Truthful (2026-11-30, Programme Slice 7): session briefs,
      // wrap-ups and scorecards are real and stored; generation
      // happens from the workspace buttons (the bot reads stored
      // briefs but never generates one), wrap-up proposals become
      // goals only on the student's confirmation, and scorecards
      // are the mentor's alone to write.
      'Every session also has Mentorly AI tools in the workspace Sessions tab. A session brief can be generated for either participant: the mentor gets a brief on the student (their target role and industry, current skills, the mentorship\'s active goals, past session topics, and latest feedback), and the student gets a brief on the mentor (their expertise areas, the same goals, and past topics). Briefs are generated from the workspace — in this chat you can read a brief that already exists ("brief me on my session with <name>"), but the AI does not generate one here.',
      'After a session has ended, either participant can write its wrap-up in the workspace — what was covered and the action items. Mentorly AI can organise that text into a summary and proposed action items; the proposals become real goals only when the student reviews and confirms them with a target date. Nothing becomes a goal without that confirmation, and with no wrap-up written there is no summary.',
      'A mentor can score a session as a mock interview with a scorecard: communication, problem-solving, technical depth, and confidence, each out of 5, plus an optional comment. Only the mentor scores, once per session (they can edit it later). The student reads their scorecards in the workspace and can ask in chat — "how did my last mock interview go" or "show my interview trend" for every scorecard with per-category averages.',
      'Talks are group sessions, separate from 1:1 sessions: a mentor, a placement officer, or an admin hosts a talk on the Talks page with a title, a time, a seat capacity, and a real meeting link they paste themselves — Mentorly never generates the link. Students RSVP from the Talks page; when a talk fills up, further RSVPs join a waitlist in order, and when a confirmed student cancels, the first waitlisted student is promoted and notified. RSVPs close once the talk has started, and the host can cancel the talk, which notifies everyone attending. The join link is visible only to the host, admins, and students whose seat is confirmed.',
      // Truthful (2026-12-01, Live Talks Room): the room, its
      // presence/attendance, the in-room AI participant and the
      // end-of-talk summary are real; video stays on the host's
      // pasted link — Mentorly has no video of its own.
      'Every talk also has a live room inside Mentorly. The host (or an admin) opens it from the talk page, from 15 minutes before the scheduled start until the scheduled end; a cancelled talk\'s room never opens. While the room is live, the host, admins, and students with a confirmed seat can join it on the talk page: they see who is in the room, and they can talk in a live text conversation that is saved on the talk. Joining and leaving are recorded as attendance on the talk page. Mentorly AI joins the room too — mention @Mentorly AI in a message to ask it a question, and it answers from platform knowledge and the talk\'s context. When the host ends the room, Mentorly AI writes a summary and action items from the saved conversation; they appear on the talk page for the host and confirmed attendees, who are also notified. If the room had no conversation, or the AI engine is unavailable, no summary is invented — the page says so, and the host can generate it later. Video still happens through the host\'s own meeting link — the live room is text, presence, and the AI, not a video call.',
      'You can also do this by asking Mentorly AI in this chat — "show me the upcoming talks", "RSVP me to the design talk", "cancel my RSVP", or "show my talks" — and it reserves or cancels through the same rules. Hosting a talk is done from the Talks page form, not in chat, because the host pastes the real meeting link there.',
    ].join(' '),
  },
  {
    id: 'messages',
    title: 'Messages and chat',
    keywords: [
      'message', 'messages', 'chat', 'conversation', 'talk', 'online',
      'offline', 'presence', 'reply',
    ],
    text: [
      'Mentor and student message each other inside their mentorship, from the Messages page.',
      'Messages send in real time. A green dot means the other person is online with Messages open; a black dot means offline.',
      'Each conversation shows the mentorship status, and the mentor can schedule a meeting from inside the chat.',
    ].join(' '),
  },
  {
    id: 'notifications',
    title: 'Notifications',
    keywords: [
      'notification', 'notifications', 'bell', 'alert', 'notify',
      'notified', 'unread',
    ],
    text: [
      'Notifications appear under the bell icon and on the Notifications page in the sidebar (students, mentors, and admins all have one).',
      'Each notification shows who it is from, what happened, when it happened, and a View link that opens the relevant page — a request, a mentorship, a session, or a message.',
      'The bell shows the true unread count and hides the dot when there is nothing unread.',
      'New chat messages do not currently create a notification.',
      'You can also ask Mentorly AI in this chat "what are my notifications?" to hear your unread notifications, and "mark my notifications as read" to mark them all read.',
    ].join(' '),
  },
  {
    id: 'calendar',
    title: 'Calendar and notes',
    keywords: [
      'calendar', 'note', 'notes', 'holiday', 'holidays', 'date',
      'diwali', 'christmas', 'republic day',
    ],
    text: [
      'The Calendar page is a month view where you can add personal notes to any day. Notes are private — only you can see them.',
      'You can also manage notes by asking Mentorly AI in this chat — for example "add a note to my calendar for December 1 that I will be on leave" — and it adds, lists, or deletes your own notes and confirms exactly what it did. Deleting a note in chat always asks you to confirm first.',
      'Indian national holidays are shown distinctly on the calendar, with a "Holidays in this month" list — for example Republic Day on 26 January, Diwali, and Christmas on 25 December.',
    ].join(' '),
  },
  {
    id: 'account',
    title: 'Account, profile, and settings',
    keywords: [
      'profile', 'settings', 'password', 'forgot', 'reset', 'security',
      'google', 'sso', 'login', 'sign in', 'name', 'edit profile',
      'update profile', 'capacity', 'availability', 'leave',
      'kudos', 'public profile', 'share profile',
    ],
    text: [
      'Your profile holds your name, academic details, skills, target role, and industry (students) or your company, role, expertise, and mentoring areas (mentors).',
      'Your display name comes from your Mentorly profile; after you update your profile name, the dashboard and header use the new name.',
      'You can also ask Mentorly AI in this chat to change parts of your own profile — for example "change my bio to …" or "add TypeScript to my skills" — and it applies the change and confirms exactly what changed, here in the chat. It can change your name, bio, headline, company, industry, expertise, mentoring areas, career summary, programme, school, year of study, graduation year, years of experience, interests, mentoring needs, session frequency, skills, career goals, target role, and target industry.',
      'Mentorly AI can never change your role, verification status, email, phone number, or password, and it can never change anyone else\'s profile — only your own, and only when you ask clearly.',
      'In Settings, under Security, you can link a Google account for sign-in. Password reset is done with a mobile OTP.',
      'Mentors set their weekly working times and leave dates from the Availability page. While on leave, their profile shows "On leave until" and new requests are blocked.',
      'Mentors can also do this by asking Mentorly AI in this chat — "mark leave from December 1 to December 3" creates the real leave record, which blocks new session requests and is visible to students, and "add availability on Mondays from 10:00 to 12:00" adds a weekly slot. Removing leave, a slot, or a note in chat always asks for a confirmation first. For anyone who is not a mentor, a leave asked for in chat is saved as a personal calendar note instead.',
      'Mentors also set how many mentees they can take at once (mentee capacity, between 1 and 20).',
      'Every mentor has a public profile page that anyone can open without signing in — it shows only what the mentor already shows in the app (name, headline, company, industry, expertise, mentoring areas, bio) plus real numbers from the platform: how many mentorships they have had, the feedback their students left, and the kudos on their profile. It never shows an email address, a phone number, or anything private. A mentor can turn the public page off from their profile (profile visibility); while it is off, the link shows an honest "this profile isn\'t public" note instead. A mentor\'s own profile page shows their public link with a copy button.',
      'Kudos is a short public thank-you a student can leave on a mentor\'s profile — only for a mentor they have a real mentorship with, one kudos per mentorship. The student can delete their own kudos, and the mentor can hide or unhide kudos on their own profile. The mentor is notified when new kudos arrives.',
      'You can also do this by asking Mentorly AI in this chat — "leave kudos for my mentor: thank you for the mock interviews" leaves it through the same mentorship rule, and "show kudos for <a mentor>" reads what is visible on their profile.',
    ].join(' '),
  },
  {
    id: 'admin',
    title: 'Admin and verification panel',
    keywords: [
      'admin', 'verify', 'verification panel', 'approve', 'officer',
      'manage users', 'dashboard admin', 'ai engine',
      'how many users', 'how many', 'total users', 'user count',
      'how many mentors', 'how many students', 'platform stats', 'statistics',
      'how many verifications', 'pending verifications', 'how many mentorships',
      'how many requests', 'how many sessions', 'platform totals', 'how many people',
      'programmes', 'cohort', 'cohorts',
    ],
    text: [
      'Admins review mentor verifications in the verification panel, which lists pending verifications only — an accepted verification leaves the list immediately.',
      'The admin AI Matching page shows the AI Engine card for Mentorly AI. It shows Active only when the local engine is reachable and ranking is enabled.',
      'Admins and alumni officers can also do verification work by asking Mentorly AI in chat: it can show who is waiting for verification and, after confirming with them first, approve a verification, reject it with a reason, or request changes with an explanation.',
      'Admins can ask this chat to show the matching weights and the AI ranking status, but the weights themselves are changed from the Admin AI Matching settings, not from chat — all six weights are set together there so they total exactly 100, and the change is audit-logged.',
      'There is no way to change a user\'s role, suspend an account, or delete a user — not in this chat and not anywhere else in Mentorly; those controls do not exist in the platform. Roles are chosen during onboarding, and a mentor\'s role is confirmed when their verification is approved.',
      'Placement officers can ask this chat for their placement dashboard numbers, search the student directory (for example, students who know a skill), open a student\'s career profile, list and post opportunities, and update a placement application\'s status. The chat never shares students\' phone numbers or email addresses. Students apply to opportunities themselves — from their Placements page, or by asking this chat (for example, \'apply to the SDE Intern opportunity at TechCorp\') — and they can ask this chat to show their own applications and their statuses at any time.',
      'Placement officers and admins run programmes — themed cohorts such as a placement-season cohort or a research-mentorship cohort — from the Programmes page: creating a programme, setting its milestones, and seeing its member lists are done there, not in this chat. Students and mentors can ask this chat to list the programmes, show a programme\'s details, milestones and mentors, join a programme, leave one they have joined, or show the programmes they have joined. Joining is open while a programme is upcoming or active and closes when the programme closes; mentorship inside a programme works the usual way, by sending a request to one of its mentors.',
      'Admins can also ask this chat for live platform totals — total users by role, pending verifications, active mentorships, mentorship requests, and sessions — counted live from the platform data.',
      'Admins can also ask this chat to name or list the platform\'s users, and it answers with each user\'s name and role. Names and roles are the only user details this chat ever lists.',
    ].join(' '),
  },
];

/**
 * Score the knowledge sections against a question (lowercase substring
 * matching on the section keywords). Pure function, exported for tests.
 * Returns the sections sorted best-first with their hit counts.
 */
export function scoreKnowledgeSections(question: string): Array<{ section: KnowledgeSection; hits: number }> {
  const q = (question || '').toLowerCase();
  const scored = PLATFORM_KNOWLEDGE.map((section) => {
    let hits = 0;
    for (const keyword of section.keywords) {
      if (keyword && q.includes(keyword)) hits += 1;
    }
    return { section, hits };
  });
  scored.sort((a, b) => b.hits - a.hits);
  return scored;
}

/**
 * Pick the sections to put in the prompt: the top matches with at least
 * one keyword hit (at most `maxSections`), falling back to the overview
 * section when nothing matches — so the model always has the basic
 * "what Mentorly is" facts and never answers from nothing.
 */
export function selectKnowledgeSections(question: string, maxSections = 3): KnowledgeSection[] {
  const scored = scoreKnowledgeSections(question);
  const matched = scored.filter((s) => s.hits > 0).slice(0, maxSections).map((s) => s.section);
  if (matched.length > 0) return matched;
  const overview = PLATFORM_KNOWLEDGE.find((s) => s.id === 'overview');
  return overview ? [overview] : [];
}
