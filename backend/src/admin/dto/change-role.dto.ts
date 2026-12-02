import { IsEnum } from 'class-validator';
import { Role } from '../../database/schemas/user.schema';

/**
 * (2026-12-01, admin user management) Body of
 * PATCH /admin/users/:id/role. The value must be a real Role enum
 * member; the service additionally refuses PENDING (it means "no role
 * chosen yet" and is never an assignable role) and refuses to change
 * the acting admin's own role.
 */
export class ChangeRoleDto {
  @IsEnum(Role)
  role!: Role;
}
