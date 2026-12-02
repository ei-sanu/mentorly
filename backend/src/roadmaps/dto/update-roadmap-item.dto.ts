import { IsBoolean } from 'class-validator';

/**
 * Mark one of the student's own roadmap items done or not done
 * (Programme Slice 7, 2026-11-30). The item is addressed by its
 * stored itemId in the path; the body carries only the new state.
 */
export class UpdateRoadmapItemDto {
  @IsBoolean()
  done: boolean;
}
