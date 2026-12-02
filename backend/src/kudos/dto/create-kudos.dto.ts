import { IsString, IsNotEmpty, Matches, MaxLength } from 'class-validator';

/**
 * Leave kudos for a mentor (Programme Slice 5, 2026-11-30): one
 * short public appreciation. Exactly one field — who the kudos is
 * for comes from the route (the mentor profile id), who gives it
 * from the auth token, and which mentorship it stands on is
 * resolved in kudosService from the real Mentorship collection;
 * none of those is a body field (validateBody rejects extras).
 */
export class CreateKudosDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'text must not be blank' })
  @MaxLength(500)
  text: string;
}
