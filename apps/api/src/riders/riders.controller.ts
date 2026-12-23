import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RiderLocationDto } from './dto/location.dto';
import { RidersService } from './riders.service';

@ApiTags('Riders') @ApiBearerAuth() @UseGuards(JwtAuthGuard) @Controller('riders')
export class RidersController {
  constructor(private readonly riders: RidersService) {}

  @Get(':id/offers')
  offers(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.riders.listOffers(user, id); }

  @Post(':id/offers/:offerId/accept')
  acceptOffer(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('offerId', ParseUUIDPipe) offerId: string) { return this.riders.acceptOffer(user, id, offerId); }

  @Post(':id/location') @ApiOperation({ summary: 'Record rider coordinates and refresh the 60 second presence window' })
  updateLocation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RiderLocationDto) { return this.riders.updateLocation(user, id, dto.latitude, dto.longitude); }

  @Get('nearby') @ApiOperation({ summary: 'Find fresh, available riders within the configured radius' })
  nearby(@Query('latitude') latitude: string, @Query('longitude') longitude: string, @Query('radiusKm') radiusKm?: string, @Query('requiredCapacity') requiredCapacity?: string) {
    return this.riders.findNearby(Number(latitude), Number(longitude), radiusKm === undefined ? undefined : Number(radiusKm), requiredCapacity === undefined ? 1 : Number(requiredCapacity));
  }
}
