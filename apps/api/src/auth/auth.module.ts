import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { OwnershipGuard } from './guards/ownership.guard';

@Module({
  imports: [JwtModule.registerAsync({ useFactory: (config: ConfigService) => ({
    secret: config.get<string>('JWT_SECRET'),
    signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN') ?? '15m', issuer: 'tomato-live-api', audience: 'tomato-live-client' },
    verifyOptions: { issuer: 'tomato-live-api', audience: 'tomato-live-client' },
  }), inject: [ConfigService] })],
  controllers: [AuthController], providers: [AuthService, JwtAuthGuard, RolesGuard, OwnershipGuard],
  exports: [JwtModule, AuthService, JwtAuthGuard, RolesGuard, OwnershipGuard],
})
export class AuthModule {}
