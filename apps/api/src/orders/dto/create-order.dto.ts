import { ArrayMinSize, IsArray, IsInt, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateOrderItemDto {
  @IsString() @MaxLength(180) itemName!: string;
  @IsInt() @Min(1) @Max(100) quantity!: number;
  @IsInt() @Min(1) @Max(100000000) unitPricePaise!: number;
}

export class CreateOrderDto {
  @IsUUID() restaurantId!: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CreateOrderItemDto)
  items!: CreateOrderItemDto[];
}

export class UpdateOrderStatusDto {
  @IsString() status!: string;
}
