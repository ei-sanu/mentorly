import { IsBoolean } from 'class-validator';

/**
 * Hide or unhide one kudos on the mentor's own profile
 * (Programme Slice 5, 2026-11-30) — the mentor's moderation
 * switch. Exactly one field; whose profile it is comes from the
 * auth token in kudosService, never from the body.
 */
export class SetKudosHiddenDto {
  @IsBoolean()
  hidden: boolean;
}
