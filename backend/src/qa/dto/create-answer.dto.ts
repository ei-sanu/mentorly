import {
  IsString,
  IsNotEmpty,
  MaxLength,
  Matches,
} from 'class-validator';

/**
 * Answer a question on the Q&A board (Programme Slice 6,
 * 2026-11-30). Just the body — the question comes from the route,
 * the author from the auth token, and the author's role is read
 * from their account in the service, never from the body.
 */
export class CreateAnswerDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(5000)
  body: string;
}
