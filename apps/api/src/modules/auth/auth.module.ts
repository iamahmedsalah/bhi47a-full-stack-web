import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { RateLimiterModule } from '../../common/rate-limit/rate-limit.module';
import { AuthenticatedRateLimitGuard } from '../../common/rate-limit/authenticated-rate-limit.guard';
import { AuthService } from './auth.service';
import { AuthLoginService } from './services/auth-login.service';
import { AuthPasswordService } from './services/auth-password.service';
import { AuthSessionService } from './services/auth-session.service';
import { AuthSessionMetadataService } from './services/auth-session-metadata.service';
import {
  GOOGLE_SIGN_IN_SETTINGS_MODEL,
  GoogleSignInSettingsSchema,
  GoogleSignInSettingsService,
} from './services/google-sign-in-settings.service';
import { AuthController } from './auth.controller';
import { AuthSecurityController } from './auth-security.controller';
import {
  AuthSessionStore,
  AuthSessionSchema,
} from './services/auth-session-store.service';
import {
  RecentAuthService,
  AuthActionSchema,
} from './services/recent-auth.service';
import { RecentAuthGuard } from './guards/recent-auth.guard';
import { AuthOriginGuard } from './guards/auth-origin.guard';
import { PasskeysController } from './passkeys/passkeys.controller';
import { PasskeysService } from './passkeys/passkeys.service';
import {
  PasskeyCredentialSchema,
  PasskeyFlowSchema,
  PasskeySettingsSchema,
} from './passkeys/passkey.schemas';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { CsrfGuard } from './guards/csrf.guard';
import { FirstLoginGuard } from './guards/first-login.guard';
import { UsersModule } from '../users/users.module';
import { EmailsModule } from '../emails/emails.module';
import {
  StudentProfile,
  StudentProfileSchema,
} from '../students/schemas/student-profile.schema';
import {
  AcademicEmail,
  AcademicEmailSchema,
} from '../academic-emails/schemas/academic-email.schema';
import {
  SystemSettings,
  SystemSettingsSchema,
} from '../complaints/schemas/system-settings.schema';

@Module({
  imports: [
    RateLimiterModule,
    UsersModule,
    EmailsModule,
    MongooseModule.forFeature([
      { name: 'AuthSession', schema: AuthSessionSchema },
      { name: 'AuthAction', schema: AuthActionSchema },
      { name: 'PasskeyCredential', schema: PasskeyCredentialSchema },
      { name: 'PasskeyFlow', schema: PasskeyFlowSchema },
      { name: 'PasskeySettings', schema: PasskeySettingsSchema },
      {
        name: GOOGLE_SIGN_IN_SETTINGS_MODEL,
        schema: GoogleSignInSettingsSchema,
      },
      { name: StudentProfile.name, schema: StudentProfileSchema },
      { name: AcademicEmail.name, schema: AcademicEmailSchema },
      { name: SystemSettings.name, schema: SystemSettingsSchema },
    ]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '7d') as any,
        },
      }),
    }),
  ],
  controllers: [AuthController, PasskeysController, AuthSecurityController],
  providers: [
    AuthSessionStore,
    AuthSessionMetadataService,
    RecentAuthService,
    GoogleSignInSettingsService,
    PasskeysService,
    AuthService,
    AuthLoginService,
    AuthPasswordService,
    AuthSessionService,
    JwtStrategy,
    // Global guards - applied to all routes
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfGuard,
    },
    {
      provide: APP_GUARD,
      useClass: FirstLoginGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    { provide: APP_GUARD, useClass: AuthOriginGuard },
    { provide: APP_GUARD, useClass: AuthenticatedRateLimitGuard },
    { provide: APP_GUARD, useClass: RecentAuthGuard },
  ],
  exports: [
    JwtModule,
    JwtStrategy,
    AuthService,
    AuthLoginService,
    AuthPasswordService,
    AuthSessionService,
  ],
})
export class AuthModule {}
