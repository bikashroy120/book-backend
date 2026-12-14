/**
 * Email content. Templates hold plain text only; `renderMail` escapes it and
 * wraps it in the shared layout, so callers never build HTML by hand.
 * Edit the wording here — every email the site sends is in this file.
 */
export interface MailTemplate {
  subject: string;
  /** Short preview line shown by inbox apps next to the subject. */
  preheader?: string;
  heading: string;
  paragraphs: string[];
  /** A highlighted value, e.g. an order number or a temporary password. */
  highlight?: { label: string; value: string };
  /** Key/value lines, e.g. order items. */
  rows?: { label: string; value: string }[];
  button?: { label: string; url: string };
  /** Small print under the button. */
  footnote?: string;
}

export const BRAND = 'হসন্ত প্রকাশন';
const BRAND_LATIN = 'Hosonta Prokashon';
const ACCENT = '#0f766e';

export function escapeMailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const multiline = (value: string) =>
  escapeMailHtml(value).replace(/\r?\n/g, '<br>');

/** Only http(s) links are placed in buttons. */
function safeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function renderMail(
  template: MailTemplate,
  siteUrl?: string,
): { subject: string; html: string; text: string } {
  const button = template.button && safeUrl(template.button.url);
  const site = siteUrl ? safeUrl(siteUrl) : null;

  const paragraphs = template.paragraphs
    .map(
      (text) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#334155">${multiline(text)}</p>`,
    )
    .join('');
  const highlight = template.highlight
    ? `<div style="margin:6px 0 18px;padding:14px 16px;border-radius:10px;background:#f0fdfa;border:1px solid #99f6e4">
        <div style="font-size:12px;color:#0f766e;margin-bottom:4px">${escapeMailHtml(template.highlight.label)}</div>
        <div style="font-size:18px;font-weight:700;color:#0f172a;font-family:Consolas,Menlo,monospace;word-break:break-all">${escapeMailHtml(template.highlight.value)}</div>
      </div>`
    : '';
  const rows = template.rows?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;border-collapse:collapse;font-size:14px">${template.rows
        .map(
          (row) =>
            `<tr><td style="padding:7px 0;border-bottom:1px solid #e2e8f0;color:#475569">${escapeMailHtml(row.label)}</td><td style="padding:7px 0;border-bottom:1px solid #e2e8f0;color:#0f172a;text-align:right;font-weight:600">${escapeMailHtml(row.value)}</td></tr>`,
        )
        .join('')}</table>`
    : '';
  const buttonHtml =
    button && template.button
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 18px"><tr><td style="border-radius:10px;background:${ACCENT}">
          <a href="${escapeMailHtml(button)}" target="_blank" style="display:inline-block;padding:12px 26px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${escapeMailHtml(template.button.label)}</a>
        </td></tr></table>
        <p style="margin:0 0 14px;font-size:12px;line-height:1.6;color:#94a3b8">বাটন কাজ না করলে এই লিংকটি ব্রাউজারে খুলুন:<br><a href="${escapeMailHtml(button)}" style="color:${ACCENT};word-break:break-all">${escapeMailHtml(button)}</a></p>`
      : '';
  const footnote = template.footnote
    ? `<p style="margin:0;font-size:12px;line-height:1.6;color:#94a3b8">${multiline(template.footnote)}</p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeMailHtml(template.subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Hind Siliguri','Noto Sans Bengali',Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeMailHtml(template.preheader ?? template.heading)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:${ACCENT};padding:18px 24px;color:#ffffff;font-size:20px;font-weight:700">${BRAND}</td></tr>
<tr><td style="padding:26px 24px 22px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.4;color:#0f172a">${escapeMailHtml(template.heading)}</h1>
${paragraphs}${highlight}${rows}${buttonHtml}${footnote}
</td></tr>
<tr><td style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#94a3b8">© ${new Date().getFullYear()} ${BRAND} · ${BRAND_LATIN}${site ? ` · <a href="${escapeMailHtml(site)}" style="color:#64748b">${escapeMailHtml(new URL(site).host)}</a>` : ''}</td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    template.heading,
    '',
    ...template.paragraphs.flatMap((p) => [p, '']),
    ...(template.highlight
      ? [`${template.highlight.label}: ${template.highlight.value}`, '']
      : []),
    ...(template.rows?.length
      ? [...template.rows.map((row) => `${row.label}: ${row.value}`), '']
      : []),
    ...(button && template.button
      ? [`${template.button.label}: ${button}`, '']
      : []),
    ...(template.footnote ? [template.footnote, ''] : []),
    `— ${BRAND}${site ? ` (${site})` : ''}`,
  ].join('\n');

  return { subject: template.subject, html, text };
}

// ---- The site's emails ----------------------------------------------------

const hello = (name?: string | null) =>
  name?.trim() ? `প্রিয় ${name.trim()},` : 'প্রিয় পাঠক,';

export const mailTemplates = {
  verifyEmail(name: string, url: string): MailTemplate {
    return {
      subject: `ইমেইল যাচাই করুন — ${BRAND}`,
      preheader: 'আপনার অ্যাকাউন্টের ইমেইল ঠিকানা নিশ্চিত করুন',
      heading: 'আপনার ইমেইল যাচাই করুন',
      paragraphs: [
        hello(name),
        `${BRAND}-এ অ্যাকাউন্ট খোলার জন্য ধন্যবাদ। নিচের বাটনে ক্লিক করে আপনার ইমেইল ঠিকানাটি নিশ্চিত করুন।`,
      ],
      button: { label: 'ইমেইল যাচাই করুন', url },
      footnote:
        'লিংকটি ২৪ ঘণ্টা কাজ করবে। আপনি অ্যাকাউন্ট না খুলে থাকলে এই ইমেইলটি উপেক্ষা করুন।',
    };
  },

  resetPassword(name: string | null, url: string): MailTemplate {
    return {
      subject: `পাসওয়ার্ড রিসেট — ${BRAND}`,
      preheader: 'নতুন পাসওয়ার্ড সেট করার লিংক',
      heading: 'পাসওয়ার্ড রিসেট করুন',
      paragraphs: [
        hello(name),
        'আপনার অ্যাকাউন্টের পাসওয়ার্ড রিসেট করার অনুরোধ পেয়েছি। নতুন পাসওয়ার্ড সেট করতে নিচের বাটনে ক্লিক করুন।',
      ],
      button: { label: 'নতুন পাসওয়ার্ড সেট করুন', url },
      footnote:
        'লিংকটি ১ ঘণ্টা কাজ করবে এবং একবারই ব্যবহার করা যাবে। আপনি অনুরোধ না করে থাকলে কিছু করার দরকার নেই — আপনার পাসওয়ার্ড বদলাবে না।',
    };
  },

  staffAccount(
    name: string,
    email: string,
    password: string,
    loginUrl: string,
  ): MailTemplate {
    return {
      subject: `আপনার স্টাফ অ্যাকাউন্ট তৈরি হয়েছে — ${BRAND}`,
      heading: 'স্টাফ অ্যাকাউন্ট প্রস্তুত',
      paragraphs: [
        hello(name),
        `${BRAND}-এর ড্যাশবোর্ডে আপনার জন্য একটি অ্যাকাউন্ট খোলা হয়েছে। লগইন ইমেইল: ${email}`,
      ],
      highlight: { label: 'অস্থায়ী পাসওয়ার্ড', value: password },
      button: { label: 'লগইন করুন', url: loginUrl },
      footnote:
        'প্রথমবার লগইনের পর প্রোফাইল থেকে পাসওয়ার্ডটি বদলে নিন। এই ইমেইলটি কারো সাথে শেয়ার করবেন না।',
    };
  },

  authorApplication(
    name: string,
    approved: boolean,
    note: string | null,
    dashboardUrl: string,
  ): MailTemplate {
    return {
      subject: approved
        ? `লেখক আবেদন অনুমোদিত — ${BRAND}`
        : `লেখক আবেদনের ফলাফল — ${BRAND}`,
      heading: approved
        ? 'অভিনন্দন! আপনার লেখক আবেদন অনুমোদিত হয়েছে'
        : 'আপনার লেখক আবেদন এবার অনুমোদিত হয়নি',
      paragraphs: [
        hello(name),
        approved
          ? 'এখন থেকে ড্যাশবোর্ড থেকে আপনার পাণ্ডুলিপি জমা দিতে এবং বইয়ের হিসাব দেখতে পারবেন।'
          : 'আবেদনটি পর্যালোচনার পর এবার অনুমোদন দেওয়া সম্ভব হয়নি। প্রয়োজনীয় তথ্য ঠিক করে আবার আবেদন করতে পারেন।',
        ...(note ? [`পর্যালোচকের মন্তব্য:\n${note}`] : []),
      ],
      button: { label: 'ড্যাশবোর্ডে যান', url: dashboardUrl },
    };
  },

  manuscriptStatus(
    name: string,
    title: string,
    status: string,
    dashboardUrl: string,
  ): MailTemplate {
    const labels: Record<string, string> = {
      SUBMITTED: 'জমা হয়েছে',
      IN_REVIEW: 'পর্যালোচনা চলছে',
      REVISION_REQUESTED: 'সংশোধন প্রয়োজন',
      APPROVED: 'অনুমোদিত',
      REJECTED: 'অনুমোদিত হয়নি',
    };
    const label = labels[status] ?? status.replace(/_/g, ' ').toLowerCase();
    return {
      subject: `পাণ্ডুলিপির অবস্থা: ${label} — ${BRAND}`,
      heading: 'আপনার পাণ্ডুলিপির অবস্থা বদলেছে',
      paragraphs: [
        hello(name),
        `"${title}" পাণ্ডুলিপিটির নতুন অবস্থা নিচে দেওয়া হলো।`,
      ],
      highlight: { label: 'বর্তমান অবস্থা', value: label },
      button: { label: 'বিস্তারিত দেখুন', url: dashboardUrl },
      ...(status === 'REVISION_REQUESTED'
        ? {
            footnote:
              'ড্যাশবোর্ডে পর্যালোচকের মতামত দেখে সংশোধিত পাণ্ডুলিপি জমা দিন।',
          }
        : {}),
    };
  },

  contactReply(
    name: string | null,
    subject: string,
    reply: string,
  ): MailTemplate {
    return {
      subject: `Re: ${subject}`,
      heading: 'আপনার বার্তার উত্তর',
      paragraphs: [hello(name), reply],
      footnote: `আপনার বার্তা: "${subject}"\nআরও কিছু জানতে এই ইমেইলের উত্তর দিন।`,
    };
  },

  orderPlaced(input: {
    name: string | null;
    orderNo: string;
    items: { title: string; quantity: number; amount: string }[];
    total: string;
    paymentMethod: string;
    address: string | null;
    orderUrl: string;
  }): MailTemplate {
    return {
      subject: `অর্ডার নিশ্চিত হয়েছে #${input.orderNo} — ${BRAND}`,
      preheader: `অর্ডার #${input.orderNo} — মোট ${input.total}`,
      heading: 'আপনার অর্ডারের জন্য ধন্যবাদ!',
      paragraphs: [
        hello(input.name),
        'আমরা আপনার অর্ডারটি পেয়েছি। প্রস্তুত হলে কুরিয়ারে পাঠিয়ে আপনাকে জানানো হবে।',
      ],
      highlight: { label: 'অর্ডার নম্বর', value: `#${input.orderNo}` },
      rows: [
        ...input.items.map((item) => ({
          label: `${item.title} × ${item.quantity}`,
          value: item.amount,
        })),
        { label: 'মোট', value: input.total },
        { label: 'পেমেন্ট', value: input.paymentMethod },
        ...(input.address ? [{ label: 'ঠিকানা', value: input.address }] : []),
      ],
      button: { label: 'অর্ডার দেখুন', url: input.orderUrl },
    };
  },

  test(provider: string): MailTemplate {
    return {
      subject: `টেস্ট ইমেইল — ${BRAND}`,
      heading: 'ইমেইল সার্ভিস কাজ করছে ✓',
      paragraphs: [
        `এই ইমেইলটি পেয়ে থাকলে ${BRAND}-এর ইমেইল সেটআপ ঠিক আছে।`,
        `ব্যবহৃত সার্ভিস: ${provider}`,
      ],
      footnote: `পাঠানোর সময়: ${new Date().toISOString()}`,
    };
  },
};
