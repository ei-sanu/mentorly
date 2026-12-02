import { IsString, IsNotEmpty, MaxLength, Matches } from 'class-validator';

/**
 * Save a session wrap-up draft (Programme Slice 7, 2026-11-30).
 * The platform has no transcript, so the wrap-up is what a
 * participant writes after the session: what was covered, and the
 * action items as free text. Both are required and bounded; the
 * author is the authenticated requester, never a body field.
 */
export class SaveWrapUpDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(3000)
  coveredText: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(3000)
  actionItemsText: string;
}
