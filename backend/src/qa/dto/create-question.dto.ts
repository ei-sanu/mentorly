import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsArray,
  ArrayMaxSize,
  MaxLength,
  Matches,
} from 'class-validator';

/**
 * Post a question to the Q&A board (Programme Slice 6,
 * 2026-11-30). A bounded title and body, plus up to three short
 * tags. Tags are normalised in QaService (trimmed, lowercased,
 * de-duplicated) — the DTO only bounds them. There is deliberately
 * NO author field: the author is the authenticated requester, from
 * the token, never from the body (validateBody also rejects any
 * extra property outright). Whitespace-only values fail @Matches,
 * the same guard the talk/kudos DTOs use.
 */
export class CreateQuestionDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  title: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(5000)
  body: string;

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(24, { each: true })
  tags?: string[];
}
