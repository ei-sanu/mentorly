import {
  IsString,
  IsOptional,
  IsDateString,
  IsEnum,
  MaxLength,
} from 'class-validator';
import { ProgrammeStatus } from '../../database/schemas/programme.schema';

/**
 * Update a programme (Programme Slice 4, 2026-11-30) — every field
 * optional; the organiser (or an admin) edits only their own
 * programme, which ProgrammesService.updateProgramme enforces.
 * Moving `status` to CLOSED is how a programme stops taking new
 * members: enrolment refuses CLOSED programmes in the service.
 * When either date is present, the merged start/end pair is
 * re-checked there (end on or after start).
 */
export class UpdateProgrammeDto {
  @IsString()
  @IsOptional()
  @MaxLength(120)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  theme?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsDateString()
  @IsOptional()
  startDate?: string;

  @IsDateString()
  @IsOptional()
  endDate?: string;

  @IsEnum(ProgrammeStatus)
  @IsOptional()
  status?: ProgrammeStatus;
}
