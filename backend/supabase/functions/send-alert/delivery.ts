type TwilioConfig = { sid: string; token: string; from: string };

export type TwilioResult = { sid: string } | { retry: boolean };

/** A successful HTTP request can mean queued, so this records acceptance only. */
export async function sendTwilioSms(config: TwilioConfig | undefined, to: string, text: string, request = fetch): Promise<TwilioResult> {
  if (!config || !/^\+[1-9]\d{7,14}$/.test(to)) return { retry: false };
  try {
    const response = await request(`https://api.twilio.com/2010-04-01/Accounts/${config.sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${config.sid}:${config.token}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: config.from, Body: text }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return { retry: response.status === 429 || response.status >= 500 };
    const message = await response.json();
    if (typeof message?.sid === 'string' && message.sid.length > 0
      && ['accepted', 'queued', 'sending', 'sent', 'delivered'].includes(message.status)) {
      return { sid: message.sid };
    }
    return { retry: false };
  } catch {
    return { retry: true };
  }
}
