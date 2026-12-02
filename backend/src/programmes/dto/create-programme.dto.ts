import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsDateString,
  IsEnum,
  MaxLength,
} from 'class-validator';
import { ProgrammeStatus } from '../../database/schemas/programme.schema';

/**
 * Create a programme (Programme Slice 4, 2026-11-30). A programme
 * is a themed cohort run by the placement cell (or an admin): a
 * title, an optional theme/focus line and description, a start and
 * an end. `endDate` must be on or after `startDate` — a cross-field
 * rule the decorators cannot express, checked in
 * ProgrammesService.createProgramme. There is deliberately NO
 * createdBy field here: the organiser comes from the auth token,
 * never from the body (validateBody also rejects any extra
 * property outright). Status starts UPCOMING unless the organiser
 * says otherwise.
 */
export class CreateProgrammeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  theme?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsDateString()
  @IsNotEmpty()
  startDate: string;

  @IsDateString()
  @IsNotEmpty()
  endDate: string;

  @IsEnum(ProgrammeStatus)
  @IsOptional()
  status?: ProgrammeStatus;
}
