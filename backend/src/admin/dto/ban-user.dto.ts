import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * (2026-12-01, admin user management) Body of
 * POST /admin/users/:id/ban. The reason is optional, stored on the
 * user record (banReason) and copied into the audit log.
 */
export class BanUserDto {
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;
}
