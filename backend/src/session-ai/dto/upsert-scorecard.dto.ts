import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/**
 * A mock-interview scorecard for one session (Programme Slice 7,
 * 2026-11-30). The four rubric categories are integers 1–5 —
 * nothing else is a score. The comment is optional and bounded.
 * Only the session's mentor may submit it (the service enforces
 * that); there is deliberately no scorer field — who scored comes
 * from the auth token.
 */
export class UpsertScorecardDto {
  @IsInt()
  @Min(1)
  @Max(5)
  communication: number;

  @IsInt()
  @Min(1)
  @Max(5)
  problemSolving: number;

  @IsInt()
  @Min(1)
  @Max(5)
  technicalDepth: number;

  @IsInt()
  @Min(1)
  @Max(5)
  confidence: number;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  comment?: string;
}
