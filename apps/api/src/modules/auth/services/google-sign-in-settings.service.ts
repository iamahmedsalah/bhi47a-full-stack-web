import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Schema, type Model } from 'mongoose';

export interface GoogleSignInSettings {
  _id: string;
  studentLoginEnabled: boolean;
}

export const GOOGLE_SIGN_IN_SETTINGS_MODEL = 'GoogleSignInSettings';

export const GoogleSignInSettingsSchema = new Schema<GoogleSignInSettings>(
  {
    _id: { type: String, required: true },
    studentLoginEnabled: { type: Boolean, required: true, default: true },
  },
  { collection: 'google_sign_in_settings', timestamps: true },
);

export function readGoogleClientId(config: ConfigService) {
  return (
    config.get<string>('GOOGLE_CLIENT_ID')?.trim() ||
    config.get<string>('NEXT_PUBLIC_GOOGLE_CLIENT_ID')?.trim() ||
    ''
  );
}

@Injectable()
export class GoogleSignInSettingsService {
  private readonly logger = new Logger(GoogleSignInSettingsService.name);

  constructor(
    @InjectModel(GOOGLE_SIGN_IN_SETTINGS_MODEL)
    private readonly settings: Model<GoogleSignInSettings>,
    private readonly config: ConfigService,
  ) {}

  private get configured() {
    return readGoogleClientId(this.config).endsWith(
      '.apps.googleusercontent.com',
    );
  }

  async getSettings() {
    const settings = await this.settings.findById('global').lean();
    return {
      configured: this.configured,
      studentLoginEnabled: settings?.studentLoginEnabled ?? true,
    };
  }

  async capabilities() {
    const { configured, studentLoginEnabled } = await this.getSettings();
    return { enabled: configured && studentLoginEnabled };
  }

  async updateSettings(studentLoginEnabled: boolean, actorId: string) {
    await this.settings.updateOne(
      { _id: 'global' },
      { $set: { studentLoginEnabled } },
      { upsert: true, runValidators: true },
    );
    this.logger.log(
      JSON.stringify({
        event: 'student_google_login_setting_changed',
        actorId,
        studentLoginEnabled,
      }),
    );
    return { configured: this.configured, studentLoginEnabled };
  }

  async assertEnabled() {
    const { studentLoginEnabled } = await this.getSettings();
    if (!studentLoginEnabled) {
      throw new ForbiddenException({
        code: 'GOOGLE_SIGN_IN_DISABLED',
        message: 'تسجيل الدخول عبر Google متوقف حاليًا.',
        messageEn: 'Google sign-in is currently turned off.',
      });
    }
  }
}
