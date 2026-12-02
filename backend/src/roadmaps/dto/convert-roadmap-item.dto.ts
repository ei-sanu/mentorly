import { IsDateString, IsNotEmpty, IsString } from 'class-validator';

/**
 * Convert one roadmap item into a real goal (Programme Slice 7,
 * 2026-11-30). The goal lands under one of the student's own
 * mentorships — the student picks which — and the goals DTO
 * requires a target date, so the student picks that too. The
 * service re-checks that the mentorship is really the student's
 * before anything is created.
 */
export class ConvertRoadmapItemDto {
  @IsString()
  @IsNotEmpty()
  mentorshipId: string;

  @IsDateString()
  @IsNotEmpty()
  targetDate: string;
}
