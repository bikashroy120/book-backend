import { ConfigService } from '@nestjs/config';
import {
  BrevoMailTransport,
  MailFetch,
  ResendMailTransport,
  SendGridMailTransport,
} from './http-mail.transports';
import { parseAddress, resolveMailConfig } from './mail.config';
import { htmlToText, MailService } from './mail.service';
import { mailTemplates, renderMail } from './mail.templates';
import type { MailTransport, OutgoingMail } from './mail.types';

const envOf = (values: Record<string, string>) => (key: string) => values[key];

function serviceWith(
  values: Record<string, string>,
  transport?: MailTransport,
) {
  const config = { get: envOf(values) } as unknown as ConfigService;
  return new MailService(config, transport);
}

function fakeFetch(status = 200, body = '{}') {
  return jest.fn<ReturnType<MailFetch>, Parameters<MailFetch>>(() =>
    Promise.resolve({ status, text: () => Promise.resolve(body) }),
  );
}

const outgoing: OutgoingMail = {
  to: 'reader@example.com',
  from: { name: 'Shop', email: 'shop@example.com' },
  subject: 'Hello',
  html: '<p>Hi</p>',
  text: 'Hi',
  replyTo: 'help@example.com',
};

describe('mail config', () => {
  const from = { MAIL_FROM: 'Hosonta Prokashon <no-reply@example.com>' };

  it('parses sender addresses', () => {
    expect(parseAddress('Shop <a@b.com>')).toEqual({
      name: 'Shop',
      email: 'a@b.com',
    });
    expect(parseAddress('"Shop" <a@b.com>')).toEqual({
      name: 'Shop',
      email: 'a@b.com',
    });
    expect(parseAddress('a@b.com')).toEqual({ email: 'a@b.com' });
    expect(parseAddress('not an email')).toBeNull();
  });

  it('falls back to console when nothing is set', () => {
    const config = resolveMailConfig(envOf(from));
    expect(config).toMatchObject({
      provider: 'console',
      detected: true,
      problems: [],
    });
  });

  it('detects the provider from the credentials present', () => {
    expect(
      resolveMailConfig(envOf({ ...from, RESEND_API_KEY: 're_1' })).provider,
    ).toBe('resend');
    const smtp = resolveMailConfig(
      envOf({
        ...from,
        SMTP_HOST: 'smtp.gmail.com',
        SMTP_PORT: '465',
        SMTP_USER: 'u',
        SMTP_PASS: 'p w',
      }),
    );
    expect(smtp.provider).toBe('smtp');
    expect(smtp.smtp).toMatchObject({ port: 465, secure: true, pass: 'p w' });
    expect(
      resolveMailConfig(envOf({ ...from, SMTP_HOST: 'h' })).smtp?.secure,
    ).toBe(false);
  });

  it('reports what is missing instead of crashing', () => {
    expect(
      resolveMailConfig(envOf({ ...from, MAIL_PROVIDER: 'brevo' })).problems,
    ).toEqual(['BREVO_API_KEY is missing']);
    expect(
      resolveMailConfig(
        envOf({ MAIL_FROM: 'oops', MAIL_PROVIDER: 'mailchimp' }),
      ).problems,
    ).toHaveLength(2);
  });
});

describe('MailService', () => {
  const env = {
    MAIL_FROM: 'Shop <shop@example.com>',
    MAIL_REPLY_TO: 'help@example.com',
    FRONTEND_URL: 'https://shop.example.com',
  };

  it('only logs when no provider is configured', async () => {
    const service = serviceWith({ MAIL_FROM: env.MAIL_FROM });
    expect(service.isConfigured).toBe(false);
    await expect(
      service.sendMail({ to: 'a@b.com', subject: 's', html: '<p>x</p>' }),
    ).resolves.toEqual({
      delivered: false,
      provider: 'console',
      error: 'No email provider configured',
    });
  });

  it('fills in sender, reply-to and text, and strips header breaks', async () => {
    const sendMail = jest.fn((message: OutgoingMail) => {
      void message;
      return Promise.resolve();
    });
    const service = serviceWith(env, { name: 'smtp', sendMail });
    const result = await service.sendMail({
      to: ' reader@example.com ',
      subject: 'Hi\r\nBcc: evil@example.com',
      html: '<p>Hello<br>there <a href="https://x.test">link</a></p>',
    });
    expect(result).toEqual({ delivered: true, provider: 'smtp' });
    expect(sendMail.mock.calls[0][0]).toMatchObject({
      to: 'reader@example.com',
      subject: 'Hi Bcc: evil@example.com',
      from: { name: 'Shop', email: 'shop@example.com' },
      replyTo: 'help@example.com',
      text: 'Hello\nthere link (https://x.test)',
    });
  });

  it('never throws when the provider fails', async () => {
    const service = serviceWith(env, {
      name: 'resend',
      sendMail: () =>
        Promise.reject(new Error('Resend: the API key was rejected')),
    });
    await expect(
      service.send('reader@example.com', mailTemplates.test('Resend')),
    ).resolves.toEqual({
      delivered: false,
      provider: 'resend',
      error: 'Resend: the API key was rejected',
    });
  });

  it('refuses bad recipients', async () => {
    const sendMail = jest.fn();
    const service = serviceWith(env, { name: 'smtp', sendMail });
    for (const to of ['nope', 'a@b.com, c@d.com', 'a@b.com\r\nBcc: x@y.com']) {
      expect(
        (await service.sendMail({ to, subject: 's', html: 'x' })).delivered,
      ).toBe(false);
    }
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('builds frontend links and a secret-free status', () => {
    const service = serviceWith({
      ...env,
      SMTP_HOST: 'smtp.x.com',
      SMTP_USER: 'u',
      SMTP_PASS: 'secret',
    });
    expect(service.link('/verify-email', { token: 'a b' })).toBe(
      'https://shop.example.com/verify-email?token=a+b',
    );
    const status = service.status();
    expect(status).toMatchObject({ provider: 'smtp', configured: true });
    expect(JSON.stringify(status)).not.toContain('secret');
  });
});

describe('HTTP mail transports', () => {
  it('sends with Resend', async () => {
    const fetcher = fakeFetch();
    await new ResendMailTransport('re_key', fetcher).sendMail(outgoing);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer re_key');
    expect(JSON.parse(init.body)).toMatchObject({
      from: '"Shop" <shop@example.com>',
      to: ['reader@example.com'],
      reply_to: 'help@example.com',
    });
  });

  it('sends with Brevo', async () => {
    const fetcher = fakeFetch(201);
    await new BrevoMailTransport('xkeysib', fetcher).sendMail(outgoing);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.headers['api-key']).toBe('xkeysib');
    expect(JSON.parse(init.body)).toMatchObject({
      sender: { name: 'Shop', email: 'shop@example.com' },
      to: [{ email: 'reader@example.com' }],
      htmlContent: '<p>Hi</p>',
    });
  });

  it('sends with SendGrid, text part first', async () => {
    const fetcher = fakeFetch(202, '');
    await new SendGridMailTransport('SG.key', fetcher).sendMail(outgoing);
    const body = JSON.parse(fetcher.mock.calls[0][1].body) as {
      content: { type: string }[];
    };
    expect(body.content.map((part) => part.type)).toEqual([
      'text/plain',
      'text/html',
    ]);
  });

  it('explains provider errors', async () => {
    await expect(
      new ResendMailTransport(
        'bad',
        fakeFetch(401, '{"message":"nope"}'),
      ).sendMail(outgoing),
    ).rejects.toThrow('Resend: the API key was rejected');
    await expect(
      new BrevoMailTransport(
        'k',
        fakeFetch(400, '{"message":"sender not valid"}'),
      ).sendMail(outgoing),
    ).rejects.toThrow('Brevo: sender not valid');
  });
});

describe('mail templates', () => {
  it('escapes user text and drops unsafe links', () => {
    const { html, text } = renderMail({
      subject: 's',
      heading: '<b>Hi</b>',
      paragraphs: ['Tom & "Jerry" <script>'],
      button: { label: 'Go', url: 'javascript:alert(1)' },
    });
    expect(html).toContain('&lt;b&gt;Hi&lt;/b&gt;');
    expect(html).toContain('Tom &amp; &quot;Jerry&quot; &lt;script&gt;');
    expect(html).not.toContain('javascript:');
    expect(text).toContain('Tom & "Jerry" <script>');
  });

  it('puts the link in both versions of an email', () => {
    const url = 'https://shop.example.com/reset-password?token=abc';
    const { html, text } = renderMail(
      mailTemplates.resetPassword('Rahim', url),
    );
    expect(html).toContain(url);
    expect(text).toContain(url);
    expect(htmlToText(html)).toContain('Rahim');
  });
});
