import { Resend } from 'resend';

class EmailService {
  private resend: Resend | null = null;
  private fromEmail: string;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;
    this.fromEmail = process.env.EMAIL_FROM || 'Sprinkl <onboarding@sprinkl.biz>';

    if (apiKey && apiKey !== 're_mock_api_key') {
      this.resend = new Resend(apiKey);
    }
  }

  /**
   * Reusable email-safe branded header with Sprinkl logo
   */
  private renderEmailHeader(subtitle?: string, subtitleColor = '#52525b', headingText = 'Sprinkl'): string {
    const logoUrl = 'https://www.sprinkl.biz/sprinkl-logo.png';
    return `
      <div style="text-align: center; margin-bottom: 24px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
          <tr>
            <td style="vertical-align: middle; padding-right: 10px;">
              <a href="https://www.sprinkl.biz" target="_blank" style="text-decoration: none;">
                <img src="${logoUrl}" alt="Sprinkl" width="42" height="42" style="display: block; width: 42px; height: 42px; border-radius: 10px; border: 0;" />
              </a>
            </td>
            <td style="vertical-align: middle; text-align: left;">
              <a href="https://www.sprinkl.biz" target="_blank" style="color: #059669; font-size: 26px; font-weight: 800; letter-spacing: -0.5px; text-decoration: none; line-height: 1;">
                ${headingText}
              </a>
            </td>
          </tr>
        </table>
        ${subtitle ? `<p style="color: ${subtitleColor}; font-size: 13px; font-weight: ${subtitleColor === '#52525b' ? '500' : '700'}; margin: 8px 0 0 0;">${subtitle}</p>` : ''}
      </div>
    `;
  }

  /**
   * Reusable email-safe branded footer with Sprinkl logo and official social media links
   */
  private renderEmailFooter(): string {
    const logoUrl = 'https://www.sprinkl.biz/sprinkl-logo.png';
    const socials = [
      { name: 'X (Twitter)', url: 'https://x.com/sprinklbiz' },
      { name: 'Instagram', url: 'https://instagram.com/sprinklbiz' },
      { name: 'Telegram', url: 'https://t.me/+JbLphS_Zy3hmOGNk' },
      { name: 'WhatsApp', url: 'https://whatsapp.com/channel/0029Vb7SprinklBiz' },
      { name: 'TikTok', url: 'https://tiktok.com/@sprinklbiz' },
    ];

    const socialLinksHtml = socials
      .map(
        (s) =>
          `<a href="${s.url}" target="_blank" rel="noopener noreferrer" style="display: inline-block; margin: 4px 4px; padding: 6px 12px; background-color: #ffffff; border: 1px solid #e5e7eb; border-radius: 999px; color: #111111; font-size: 11px; font-weight: 600; text-decoration: none;">${s.name}</a>`
      )
      .join('');

    return `
      <div style="text-align: center; margin-top: 28px; padding-top: 20px; border-top: 1px solid #e5e7eb;">
        <div style="margin-bottom: 14px;">
          <p style="color: #52525b; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; margin: 0 0 10px 0;">
            Connect with Sprinkl
          </p>
          <div>${socialLinksHtml}</div>
        </div>

        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 16px auto 8px auto;">
          <tr>
            <td style="vertical-align: middle; padding-right: 7px;">
              <a href="https://www.sprinkl.biz" target="_blank" style="text-decoration: none;">
                <img src="${logoUrl}" alt="Sprinkl" width="24" height="24" style="display: block; width: 24px; height: 24px; border-radius: 6px; border: 0;" />
              </a>
            </td>
            <td style="vertical-align: middle;">
              <a href="https://www.sprinkl.biz" target="_blank" style="color: #059669; font-size: 15px; font-weight: 800; letter-spacing: -0.3px; text-decoration: none;">
                Sprinkl
              </a>
            </td>
          </tr>
        </table>

        <p style="color: #71717a; font-size: 11px; margin: 0; line-height: 18px;">
          &copy; ${new Date().getFullYear()} Sprinkl &middot; Automated Cash, Crypto &amp; Airtime Giveaways<br>
          <a href="https://www.sprinkl.biz" target="_blank" style="color: #059669; text-decoration: none; font-weight: 600;">www.sprinkl.biz</a>
        </p>
      </div>
    `;
  }

  /**
   * Helper to render a copy-ready verification code email template
   */
  private renderCodeTemplate({
    title,
    subtitle,
    fullName,
    code,
    description,
    expiryMinutes = 10,
    actionUrl,
    actionText,
  }: {
    title: string;
    subtitle: string;
    fullName: string;
    code: string;
    description: string;
    expiryMinutes?: number;
    actionUrl?: string;
    actionText?: string;
  }) {
    return `
      <!-- Standard Email Preheader for Gmail, Apple Mail & Outlook OTP parsing -->
      <div style="display:none; font-size:1px; line-height:1px; max-height:0px; max-width:0px; opacity:0; overflow:hidden; mso-hide:all; font-family: sans-serif;">
        Your Sprinkl verification code is ${code}. Valid for ${expiryMinutes} minutes.
      </div>

      <div style="background-color: rgb(249,249,249); padding: 40px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111111;">
        <div style="max-width: 580px; margin: 0 auto;">
          ${this.renderEmailHeader(subtitle)}

          <div style="background-color: #ffffff; padding: 32px 28px; border-radius: 14px; border: 1px solid #e5e7eb; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04); text-align: center;">
            <h2 style="color: #000000; font-size: 20px; font-weight: 800; margin: 0 0 14px 0;">${title}</h2>
            <p style="color: #111111; font-size: 14px; line-height: 22px; margin: 0 0 24px 0; text-align: left;">
              Hello <strong>${fullName || 'Host'}</strong>,<br><br>
              ${description}
            </p>

            <!-- Canonical Verification Code Container optimized for Gmail AI / OTP extraction -->
            <div style="margin: 28px auto; text-align: center;">
              <p style="color: #52525b; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; margin: 0 0 12px 0;">
                Verification Code
              </p>
              <div style="display: inline-block; background-color: #ecfdf5; border: 2px solid #10b981; border-radius: 12px; padding: 16px 40px; user-select: all; -webkit-user-select: all;">
                <span style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 36px; font-weight: 900; letter-spacing: 6px; color: #047857; user-select: all; -webkit-user-select: all; display: inline-block;">${code}</span>
              </div>
              <p style="color: #52525b; font-size: 12px; margin: 12px 0 0 0;">
                This code will expire in <strong style="color: #000000;">${expiryMinutes} minutes</strong>.
              </p>
            </div>

            ${
              actionUrl && actionText
                ? `
              <div style="margin: 24px 0 16px 0;">
                <a href="${actionUrl}" style="background-color: #10b981; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 14px 32px; border-radius: 10px; display: inline-block;">
                  ${actionText}
                </a>
              </div>
              <p style="color: #52525b; font-size: 11px; line-height: 16px; word-break: break-all; margin-top: 12px;">
                Or copy link: <a href="${actionUrl}" style="color: #059669; font-weight: 600;">${actionUrl}</a>
              </p>
              `
                : ''
            }

            <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb;">
              <p style="color: #52525b; font-size: 12px; margin: 0; line-height: 18px;">
                If you did not initiate this request, please secure your account immediately or contact support.
              </p>
            </div>
          </div>

          ${this.renderEmailFooter()}
        </div>
      </div>
    `;
  }

  /**
   * Helper to render clean plain text for email clients (Gmail / iOS Mail code parsers)
   */
  private renderPlainTextCode({
    fullName,
    code,
    description,
    expiryMinutes = 10,
    actionUrl,
  }: {
    fullName: string;
    code: string;
    description: string;
    expiryMinutes?: number;
    actionUrl?: string;
  }): string {
    return [
      `Your Sprinkl verification code is: ${code}`,
      '',
      `Hello ${fullName || 'Host'},`,
      '',
      description,
      '',
      `Verification Code: ${code}`,
      '',
      `This code will expire in ${expiryMinutes} minutes.`,
      '',
      actionUrl ? `Direct link: ${actionUrl}` : '',
      '',
      'If you did not initiate this request, please secure your account immediately.',
      '',
      '— Sprinkl (https://sprinkl.biz)',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Send login verification code (2FA)
   */
  async sendLoginOtpEmail(email: string, fullName: string, otp: string) {
    const description = 'A sign-in attempt was requested for your Sprinkl account. Enter the verification code below to complete your login:';
    const html = this.renderCodeTemplate({
      title: 'Login Verification Code',
      subtitle: 'Host Account Security',
      fullName,
      code: otp,
      description,
      expiryMinutes: 10,
    });
    const text = this.renderPlainTextCode({
      fullName,
      code: otp,
      description,
      expiryMinutes: 10,
    });

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Login verification OTP for ${email}: ${otp}`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: email,
        subject: `Your Sprinkl verification code is ${otp}`,
        html,
        text,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error('[EmailService Login OTP Error]', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Send email verification link and copyable 6-digit code
   */
  async sendVerificationEmail(
    email: string,
    fullName: string,
    token: string,
    clientOrigin?: string,
    code?: string
  ) {
    const domain = clientOrigin || process.env.DOMAIN || 'https://www.sprinkl.biz';
    const verifyUrl = `${domain}/verify-email?token=${token}`;
    const displayCode = code || token.slice(0, 6).toUpperCase();
    const description = 'Welcome to Sprinkl! To activate your host wallet and start launching giveaways, verify your email using this 6-digit code or the button below:';

    const html = this.renderCodeTemplate({
      title: 'Verify Your Email Address',
      subtitle: 'Automated Cash & Crypto Giveaways',
      fullName,
      code: displayCode,
      description,
      expiryMinutes: 60 * 24, // 24 hours
      actionUrl: verifyUrl,
      actionText: 'Verify Email Address',
    });
    const text = this.renderPlainTextCode({
      fullName,
      code: displayCode,
      description,
      expiryMinutes: 60 * 24,
      actionUrl: verifyUrl,
    });

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Verification link for ${email}: ${verifyUrl} | Code: ${displayCode}`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: email,
        subject: `Verify your email: ${displayCode}`,
        html,
        text,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error('[EmailService Verification Error]', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Send a 6-digit password reset OTP to the user's email
   */
  async sendPasswordResetOtpEmail(email: string, fullName: string, otp: string) {
    const description = 'We received a request to reset your Sprinkl password. Enter the 6-digit code below to set your new password:';
    const html = this.renderCodeTemplate({
      title: 'Reset Your Password',
      subtitle: 'Host Account Security',
      fullName,
      code: otp,
      description,
      expiryMinutes: 15,
    });
    const text = this.renderPlainTextCode({
      fullName,
      code: otp,
      description,
      expiryMinutes: 15,
    });

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Password reset OTP for ${email}: ${otp}`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: email,
        subject: `Your Sprinkl password reset code is ${otp}`,
        html,
        text,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error('[EmailService Reset OTP Error]', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Send notification email to admin when a user submits a support chat message
   */
  async sendSupportNotificationEmail(params: {
    senderName: string;
    senderEmail: string;
    messageText: string;
    sessionId: string;
    attachments?: Array<{ filename: string; url: string; size: number }>;
  }) {
    const domain = process.env.DOMAIN || 'https://www.sprinkl.biz';
    const adminEmail = process.env.ADMIN_EMAIL || process.env.SUPPORT_EMAIL || 'notifications@sprinkl.biz';

    const attachmentListHtml =
      params.attachments && params.attachments.length > 0
        ? `
        <div style="margin-top: 16px; padding: 14px; background-color: rgb(249,249,249); border-radius: 8px; border: 1px solid #e5e7eb;">
          <p style="color: #52525b; font-size: 11px; font-weight: 700; margin: 0 0 8px 0; text-transform: uppercase; letter-spacing: 0.5px;">
            Attachments (${params.attachments.length}):
          </p>
          <ul style="margin: 0; padding-left: 20px; color: #059669; font-size: 13px;">
            ${params.attachments
              .map(
                (att) =>
                  `<li style="margin-bottom: 6px;"><a href="${att.url}" target="_blank" style="color: #059669; font-weight: 600; text-decoration: underline;">${att.filename}</a> <span style="color: #52525b;">(${Math.round(att.size / 1024)} KB)</span></li>`
              )
              .join('')}
          </ul>
        </div>
      `
        : '';

    const html = `
      <div style="background-color: rgb(249,249,249); padding: 36px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111111;">
        <div style="max-width: 580px; margin: 0 auto;">
          ${this.renderEmailHeader(`⚠️ Live Agent Escalation Requested by ${params.senderName}`, '#b45309', 'Sprinkl Support')}

          <div style="background-color: #ffffff; padding: 28px; border-radius: 14px; border: 1px solid #e5e7eb; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);">
            <div style="border-bottom: 1px solid #e5e7eb; padding-bottom: 16px; margin-bottom: 16px;">
              <p style="color: #111111; font-size: 13px; margin: 4px 0;"><strong style="color: #000000;">From:</strong> ${params.senderName} (<a href="mailto:${params.senderEmail}" style="color: #059669; font-weight: 600;">${params.senderEmail}</a>)</p>
              <p style="color: #111111; font-size: 13px; margin: 4px 0;"><strong style="color: #000000;">Session ID:</strong> <code style="background-color: rgb(249,249,249); padding: 2px 6px; border-radius: 4px; border: 1px solid #e5e7eb; color: #000000;">${params.sessionId}</code></p>
              <p style="color: #111111; font-size: 13px; margin: 4px 0;"><strong style="color: #000000;">Received At:</strong> ${new Date().toLocaleString()}</p>
            </div>

            <p style="color: #52525b; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin: 0 0 8px 0;">User Message / Request:</p>
            <div style="background-color: rgb(249,249,249); padding: 16px; border-radius: 10px; border: 1px solid #e5e7eb; color: #111111; font-size: 14px; line-height: 22px; white-space: pre-wrap;">${params.messageText}</div>

            ${attachmentListHtml}

            <div style="text-align: center; margin-top: 24px;">
              <a href="${domain}/admin?tab=support&session=${params.sessionId}" style="background-color: #10b981; color: #ffffff; font-weight: 700; font-size: 13px; text-decoration: none; padding: 12px 22px; border-radius: 10px; display: inline-block; margin: 4px;">
                Open in Admin Chat Desk
              </a>
              <a href="mailto:${params.senderEmail}?subject=Re:%20Sprinkl%20Support%20Inquiry%20(Session%20${params.sessionId})" style="background-color: #ffffff; color: #111111; font-weight: 600; font-size: 13px; text-decoration: none; padding: 11px 22px; border-radius: 10px; display: inline-block; border: 1px solid #d4d4d8; margin: 4px;">
                Reply via Email
              </a>
            </div>
          </div>

          ${this.renderEmailFooter()}
        </div>
      </div>
    `;

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Agent escalation email to ${adminEmail} from ${params.senderEmail}: "${params.messageText}"`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: adminEmail,
        replyTo: params.senderEmail,
        subject: `[Sprinkl Support] Message from ${params.senderName}`,
        html,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error('[EmailService Support Notification Error]', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Send notification to user when an admin replies to their support chat
   */
  async sendAdminReplyNotificationEmail(params: {
    userName: string;
    userEmail: string;
    adminName: string;
    replyText: string;
    sessionId: string;
  }) {
    if (!params.userEmail || params.userEmail.includes('@guest') || params.userEmail.includes('support-guest')) {
      return { success: false, reason: 'Guest email, skipped' };
    }

    const domain = process.env.DOMAIN || 'https://www.sprinkl.biz';
    const html = `
      <div style="background-color: rgb(249,249,249); padding: 36px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111111;">
        <div style="max-width: 580px; margin: 0 auto;">
          ${this.renderEmailHeader('New reply from our support team', '#52525b', 'Sprinkl Support')}

          <div style="background-color: #ffffff; padding: 28px; border-radius: 14px; border: 1px solid #e5e7eb; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);">
            <p style="color: #111111; font-size: 14px; line-height: 22px; margin-top: 0;">
              Hello <strong>${params.userName || 'there'}</strong>,<br><br>
              <strong style="color: #000000;">${params.adminName || 'A support specialist'}</strong> from Sprinkl has replied to your conversation:
            </p>

            <div style="background-color: rgb(249,249,249); padding: 16px; border-radius: 10px; border: 1px solid #e5e7eb; color: #111111; font-size: 14px; line-height: 22px; margin: 16px 0; white-space: pre-wrap;">${params.replyText}</div>

            <div style="text-align: center; margin-top: 24px;">
              <a href="${domain}" style="background-color: #10b981; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 13px 28px; border-radius: 10px; display: inline-block;">
                View Chat &amp; Reply
              </a>
            </div>
          </div>

          ${this.renderEmailFooter()}
        </div>
      </div>
    `;

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Admin reply email to user ${params.userEmail}: "${params.replyText}"`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: params.userEmail,
        subject: `Re: Sprinkl Support - New message from ${params.adminName}`,
        html,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error('[EmailService User Reply Error]', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Send high-priority security alert when a login occurs from an unknown location/device
   */
  async sendUnknownLocationSecurityAlertEmail(params: {
    email: string;
    fullName: string;
    ip: string;
    city: string;
    region?: string;
    country: string;
    browser: string;
    os: string;
    device: string;
    loginTime: Date;
  }) {
    const domain = process.env.DOMAIN || 'https://www.sprinkl.biz';
    const locationString =
      params.city && params.city !== 'Unknown City'
        ? `${params.city}${params.region && params.region !== 'Unknown Region' ? `, ${params.region}` : ''}, ${params.country}`
        : params.country || 'Unknown Location';

    const formattedTime = params.loginTime.toUTCString();

    const html = `
      <div style="background-color: rgb(249,249,249); padding: 40px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111111;">
        <div style="max-width: 580px; margin: 0 auto;">
          ${this.renderEmailHeader('🚨 High-Priority Security Alert', '#dc2626')}

          <div style="background-color: #ffffff; padding: 32px 28px; border-radius: 14px; border: 1px solid #fecaca; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);">
            <div style="text-align: center; margin-bottom: 20px;">
              <div style="display: inline-block; background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 50%; width: 56px; height: 56px; line-height: 56px; font-size: 26px;">
                ⚠️
              </div>
              <h2 style="color: #000000; font-size: 20px; font-weight: 800; margin: 12px 0 6px 0;">New Login from Unknown Location</h2>
              <p style="color: #52525b; font-size: 13px; margin: 0;">
                Your Sprinkl host account was just accessed from an unrecognized location or device.
              </p>
            </div>

            <div style="background-color: rgb(249,249,249); border-radius: 12px; padding: 18px 20px; border: 1px solid #e5e7eb; margin: 20px 0;">
              <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
                <tr>
                  <td style="color: #52525b; padding: 6px 0; width: 35%;">📍 Location:</td>
                  <td style="color: #000000; font-weight: 700; padding: 6px 0;">${locationString}</td>
                </tr>
                <tr>
                  <td style="color: #52525b; padding: 6px 0;">💻 Device / Browser:</td>
                  <td style="color: #111111; font-weight: 600; padding: 6px 0;">${params.browser} on ${params.os} (${params.device})</td>
                </tr>
                <tr>
                  <td style="color: #52525b; padding: 6px 0;">🌐 IP Address:</td>
                  <td style="color: #059669; font-family: monospace; font-weight: 700; padding: 6px 0;">${params.ip}</td>
                </tr>
                <tr>
                  <td style="color: #52525b; padding: 6px 0;">⏰ Time (UTC):</td>
                  <td style="color: #111111; font-weight: 500; padding: 6px 0;">${formattedTime}</td>
                </tr>
              </table>
            </div>

            <p style="color: #111111; font-size: 13px; line-height: 20px; margin-bottom: 18px;">
              <strong style="color: #000000;">Was this you?</strong><br>
              If you recently signed in from this location, you can safely ignore this message. We've added this location to your trusted sign-in history.
            </p>

            <p style="color: #b91c1c; font-size: 13px; line-height: 20px; margin-bottom: 24px;">
              <strong>Don't recognize this sign-in?</strong><br>
              Someone may have accessed your account. Reset your password immediately and secure your wallet funds:
            </p>

            <div style="text-align: center; margin-bottom: 8px;">
              <a href="${domain}/forgot-password" style="background-color: #dc2626; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 13px 28px; border-radius: 10px; display: inline-block;">
                Lock Account &amp; Reset Password
              </a>
            </div>
          </div>

          ${this.renderEmailFooter()}
        </div>
      </div>
    `;

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Unknown location alert for ${params.email}: ${locationString} (${params.ip})`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: params.email,
        subject: `🚨 Security Alert: New Login from ${params.city && params.city !== 'Unknown City' ? params.city : params.country || 'Unknown Location'}`,
        html,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error('[EmailService Unknown Location Alert Error]', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Branded Feature / Product Update Announcement Email (uses rgb(249,249,249) light theme)
   */
  async sendFeatureAnnouncementEmail(params: {
    email: string;
    fullName?: string;
    subject: string;
    headline: string;
    badge?: string;
    body: string;
    highlights?: string[];
    ctaText?: string;
    ctaUrl?: string;
  }) {
    const domain = process.env.DOMAIN || 'https://www.sprinkl.biz';
    const safeName = (params.fullName || 'there').split(' ')[0];
    const badgeText = params.badge?.trim() || "What's New on Sprinkl";
    const ctaText = params.ctaText?.trim() || 'Explore New Features';
    const rawCtaUrl = params.ctaUrl?.trim() || '/dashboard/create';
    const ctaUrl = rawCtaUrl.startsWith('http') ? rawCtaUrl : `${domain}${rawCtaUrl.startsWith('/') ? '' : '/'}${rawCtaUrl}`;

    const escapeHtml = (str: string) =>
      str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const bodyParagraphsHtml = params.body
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map(
        (line) =>
          `<p style="color: #111111; font-size: 14px; line-height: 23px; margin: 0 0 14px 0;">${escapeHtml(line)}</p>`
      )
      .join('');

    const highlightsList = (params.highlights || []).map((h) => h.trim()).filter(Boolean);
    const highlightsHtml =
      highlightsList.length > 0
        ? `
          <div style="background-color: rgb(249, 249, 249); border: 1px solid #e5e7eb; border-radius: 12px; padding: 18px 20px; margin: 20px 0 24px 0;">
            <p style="color: #059669; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; margin: 0 0 12px 0;">
              Highlights Included
            </p>
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width: 100%;">
              ${highlightsList
                .map(
                  (item) => `
                  <tr>
                    <td style="vertical-align: top; width: 20px; padding: 4px 8px 4px 0; color: #059669; font-weight: 800; font-size: 14px;">&#10003;</td>
                    <td style="vertical-align: top; padding: 4px 0; color: #111111; font-size: 13px; line-height: 20px; font-weight: 500;">${escapeHtml(item)}</td>
                  </tr>`
                )
                .join('')}
            </table>
          </div>
        `
        : '';

    const html = `
      <div style="display:none; font-size:1px; line-height:1px; max-height:0px; max-width:0px; opacity:0; overflow:hidden; mso-hide:all;">
        ${escapeHtml(params.headline)} — ${escapeHtml(params.body.slice(0, 120))}
      </div>
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: rgb(249, 249, 249); padding: 40px 20px; color: #111111;">
        <div style="max-width: 560px; margin: 0 auto;">
          ${this.renderEmailHeader('Product Update')}

          <div style="background-color: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 32px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.04);">
            <div style="margin-bottom: 16px;">
              <span style="display: inline-block; background-color: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.7px; padding: 5px 12px; border-radius: 999px;">
                ${escapeHtml(badgeText)}
              </span>
            </div>

            <h2 style="color: #000000; font-size: 22px; font-weight: 800; line-height: 30px; margin: 0 0 14px 0; letter-spacing: -0.3px;">
              ${escapeHtml(params.headline)}
            </h2>

            <p style="color: #3f3f46; font-size: 14px; line-height: 22px; margin: 0 0 16px 0;">
              Hi <strong style="color: #000000;">${escapeHtml(safeName)}</strong>,
            </p>

            ${bodyParagraphsHtml}
            ${highlightsHtml}

            <div style="text-align: center; margin-top: 24px;">
              <a href="${ctaUrl}" target="_blank" style="background-color: #10b981; color: #ffffff; font-weight: 800; font-size: 14px; text-decoration: none; padding: 14px 30px; border-radius: 12px; display: inline-block; letter-spacing: 0.1px;">
                ${escapeHtml(ctaText)} &rarr;
              </a>
            </div>
          </div>

          ${this.renderEmailFooter()}
        </div>
      </div>
    `;

    if (!this.resend) {
      console.log(`[EmailService Dev Mock] Feature announcement to ${params.email}: "${params.subject}"`);
      return { success: true, mock: true };
    }

    try {
      const data = await this.resend.emails.send({
        from: this.fromEmail,
        to: params.email,
        subject: params.subject,
        html,
      });
      return { success: true, data };
    } catch (err: any) {
      console.error(`[EmailService Feature Announcement Error] (${params.email}):`, err.message);
      return { success: false, error: err.message };
    }
  }
}

export default new EmailService();
