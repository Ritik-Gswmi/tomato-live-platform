import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'customer@example.com' })
  @IsEmail() @MaxLength(320) email!: string;
  @ApiProperty({ minLength: 8, writeOnly: true })
  @IsString() @MinLength(8) @MaxLength(72) password!: string;
  @ApiProperty({ example: 'Asha Kumar' })
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @ApiProperty({ required: false })
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
}
