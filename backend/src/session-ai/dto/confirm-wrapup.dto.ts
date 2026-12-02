import { IsDateString, IsNotEmpty } from 'class-validator';

/**
 * Confirm a wrap-up's proposed action items as real goals
 * (Programme Slice 7, 2026-11-30). The goals DTO requires a
 * target date for every goal, so the confirming student chooses
 * ONE date here and it applies to every goal created from the
 * proposals. Only the mentorship's student can confirm — the
 * service enforces that; this DTO only bounds the payload.
 */
export class ConfirmWrapUpDto {
  @IsDateString()
  @IsNotEmpty()
  targetDate: string;
}
