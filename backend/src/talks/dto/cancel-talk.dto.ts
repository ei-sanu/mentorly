import { IsString, IsOptional, MaxLength } from 'class-validator';

/**
 * Cancel a talk (Programme Slice 5, 2026-11-30): the reason is
 * optional — when the host gives one it is stored on the talk and
 * quoted in the cancellation notification to attendees.
 */
export class CancelTalkDto {
  @IsString()
  @IsOptional()
  @MaxLength(200)
  reason?: string;
}
