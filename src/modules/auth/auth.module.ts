import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailVerificationController } from './email-verification.controller';

@Module({
  controllers: [AuthController, EmailVerificationController],
  providers: [AuthService],
})
export class AuthModule {}
