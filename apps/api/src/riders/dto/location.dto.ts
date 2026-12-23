import { ApiProperty } from '@nestjs/swagger';
import { IsLatitude, IsLongitude } from 'class-validator';

export class RiderLocationDto {
  @ApiProperty({ example: 12.9716 })
  @IsLatitude()
  latitude!: number;

  @ApiProperty({ example: 77.5946 })
  @IsLongitude()
  longitude!: number;
}
