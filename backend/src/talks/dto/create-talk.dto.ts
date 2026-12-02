import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsDateString,
  IsInt,
  Matches,
  Min,
  Max,
  MaxLength,
} from 'class-validator';

/**
 * Create a talk (Programme Slice 5, 2026-11-30). A talk is a
 * group session hosted by a mentor, a placement officer, or an
 * admin: a title, when it runs, how many seats, and the REAL
 * meeting link the host pastes (http/https is checked in the
 * talks service, the sessions rule — a link is never generated).
 * `endsAt` must be after `startsAt` — a cross-field rule the
 * decorators cannot express, checked in TalksService.createTalk.
 * There is deliberately NO host field here: the host comes from
 * the auth token, never from the body (validateBody also rejects
 * any extra property outright).
 */
export class CreateTalkDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'title must not be blank' })
  @MaxLength(120)
  title: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsDateString()
  @IsNotEmpty()
  startsAt: string;

  @IsDateString()
  @IsNotEmpty()
  endsAt: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  capacity: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  meetingUrl: string;
}
