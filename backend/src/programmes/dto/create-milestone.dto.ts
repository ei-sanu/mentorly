import { IsString, IsNotEmpty, IsDateString, MaxLength } from 'class-validator';

/**
 * Add one milestone to a programme (Programme Slice 4, 2026-11-30).
 * Milestones are the organiser's shared checkpoints — a title and
 * a due date, shown to every member in due-date order. Only the
 * programme's organiser (or an admin) can add one; that check
 * lives in ProgrammesService.addMilestone.
 */
export class CreateMilestoneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @IsDateString()
  @IsNotEmpty()
  dueDate: string;
}
