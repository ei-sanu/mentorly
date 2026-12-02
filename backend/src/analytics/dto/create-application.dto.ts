import { IsString, IsOptional, MaxLength } from 'class-validator';

/**
 * Apply to one opportunity (Programme Slice 1, 2026-11-30). The
 * PlacementApplication schema has exactly one free-text field —
 * `notes` — so that is the only body field this DTO accepts. There
 * is deliberately NO student id and NO opportunity id here: the
 * student comes from the auth token and the opportunity from the
 * route path, never from the body (validateBody also rejects any
 * extra property outright). `notes` is optional — applying with no
 * note is the normal case.
 */
export class CreateApplicationDto {
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  notes?: string;
}
