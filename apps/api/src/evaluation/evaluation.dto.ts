import { Type } from 'class-transformer';
import { IsInt, IsLatitude, IsLongitude, IsObject, Max, Min, ValidateNested } from 'class-validator';

class NearDto {
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lng!: number;
}

export class CreateEvaluationActorsDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100) riders!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) restaurants!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) customers!: number;
  @IsObject() @ValidateNested() @Type(() => NearDto) near!: NearDto;
  @Type(() => Number) @IsInt() @Min(1) @Max(20) rider_capacity!: number;
}
