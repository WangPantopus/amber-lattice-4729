const mockSendMail = jest.fn();
const mockVerify = jest.fn();
const mockCreateTransport = jest.fn();
jest.mock('nodemailer', () => ({ createTransport: (...args) => mockCreateTransport(...args) }));

const originalEnv = { ...process.env };
const smtp = { SMTP_HOST: 'smtp.test.local', SMTP_USER: 'test', SMTP_PASS: 'test' };
const message = { to: 'test@example.com', subject: 'Verify', text: 'secret-auth-link', html: '<p>secret-auth-link</p>' };
const guestSlot = {
  toEmail: 'test@example.com', guestName: 'Helper <one>', trainTitle: 'Meals & help',
  slotLabel: 'Dinner', slotDate: 'Mon, Oct 5', slotTime: '14:00',
  contributionMode: 'cook', supportTrainId: 'train',
};

function loadService(env = {}) {
  jest.resetModules();
  process.env = { ...originalEnv };
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'APP_ENV', 'NODE_ENV', 'EMAIL_DELIVERY_MODE']) {
    delete process.env[key];
  }
  Object.assign(process.env, env);
  mockCreateTransport.mockReturnValue({ sendMail: mockSendMail, verify: mockVerify });
  return require('../../services/emailService');
}

beforeEach(() => {
  jest.resetAllMocks();
  mockSendMail.mockResolvedValue({ messageId: 'smtp-id', accepted: ['test@example.com'] });
  mockVerify.mockResolvedValue(true);
});
afterAll(() => { process.env = originalEnv; });

test.each([
  {},
  { NODE_ENV: 'development' },
  { NODE_ENV: 'production' },
  { NODE_ENV: 'production', APP_ENV: 'staging' },
  { NODE_ENV: 'development', APP_ENV: 'staging', EMAIL_DELIVERY_MODE: 'log' },
  { NODE_ENV: 'test', APP_ENV: 'production', EMAIL_DELIVERY_MODE: 'log' },
])('missing SMTP cannot claim delivery for %j', async (env) => {
  const service = loadService(env);
  expect(await service.checkDeliveryAvailability()).toMatchObject({ available: false });
  expect(await service.sendEmail(message)).toEqual({ success: false, error: 'EMAIL_UNAVAILABLE' });
  expect(await service.sendGuestReservationConfirmationEmail({ ...guestSlot, isReminder: true }))
    .toEqual({ success: false, error: 'EMAIL_UNAVAILABLE' });
  expect(await service.sendGuestReservationReminderEmail({ ...guestSlot, reminderDay: 'tomorrow' }))
    .toEqual({ success: false, error: 'EMAIL_UNAVAILABLE' });
  expect(mockSendMail).not.toHaveBeenCalled();
});

test('explicit local preview is marked and does not log auth links', async () => {
  const service = loadService({ NODE_ENV: 'development', EMAIL_DELIVERY_MODE: 'log' });
  expect(await service.checkDeliveryAvailability()).toEqual({ available: true, preview: true });
  expect(await service.sendEmail(message)).toMatchObject({ success: true, preview: true });
  expect(await service.sendGuestReservationConfirmationEmail({ ...guestSlot, isReminder: true }))
    .toMatchObject({ success: true, preview: true });
  expect(await service.sendGuestReservationReminderEmail({ ...guestSlot, reminderDay: 'today' }))
    .toMatchObject({ success: true, preview: true });
  const logger = require('../../utils/logger');
  expect(JSON.stringify([logger.info.mock.calls, logger.debug.mock.calls])).not.toContain('secret-auth-link');
  expect(mockSendMail).not.toHaveBeenCalled();
});

test('SMTP readiness authenticates without sending a message', async () => {
  const service = loadService({ ...smtp, APP_ENV: 'staging', NODE_ENV: 'production' });
  expect(await service.checkDeliveryAvailability()).toEqual({ available: true });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockSendMail).not.toHaveBeenCalled();
  expect(await service.sendEmail(message)).toEqual({ success: true, messageId: 'smtp-id' });
  expect(await service.sendGuestReservationConfirmationEmail(guestSlot))
    .toEqual({ success: true, messageId: 'smtp-id' });
  expect(mockSendMail).toHaveBeenLastCalledWith(expect.objectContaining({
    to: 'test@example.com', subject: `You're signed up to help with a Support Train on ${guestSlot.slotDate}`,
    html: expect.stringContaining("You're Signed Up!"),
  }));
  // Nothing a person typed is in the signup email, nor in a reminder to an address nobody has confirmed.
  expect(JSON.stringify(mockSendMail.mock.calls.at(-1)[0])).not.toMatch(/Helper|Meals|Dinner/);
  expect(await service.sendGuestReservationConfirmationEmail({ ...guestSlot, isReminder: true }))
    .toEqual({ success: true, messageId: 'smtp-id' });
  expect(mockSendMail.mock.calls.at(-1)[0].subject).toBe('Reminder: your Support Train sign-up');
  expect(JSON.stringify(mockSendMail.mock.calls.at(-1)[0])).not.toMatch(/Helper|Meals|Dinner/);
  expect(await service.sendGuestReservationConfirmationEmail({ ...guestSlot, isReminder: true, confirmed: true }))
    .toEqual({ success: true, messageId: 'smtp-id' });
  const reminder = mockSendMail.mock.calls.at(-1)[0];
  expect(reminder.subject).toBe('Reminder: Meals & help');
  expect(reminder.html).toContain('Your Slot Reminder');
  expect(reminder.html).toContain('Helper &lt;one&gt;');
  expect(reminder.html).toContain('Meals &amp; help');
  expect(reminder.text).toContain('Dinner · Mon, Oct 5\nTime: 14:00');
  expect(reminder.text).toContain('Type: Home-cooked meal');
  expect(reminder.text).not.toMatch(/private_note|delivery_address/);
  expect(mockSendMail).toHaveBeenCalledTimes(4);
});

test('unreachable SMTP is unavailable without exposing provider details', async () => {
  const service = loadService(smtp);
  mockVerify.mockRejectedValue(new Error('private SMTP details'));
  expect(await service.checkDeliveryAvailability()).toEqual({ available: false, code: 'EMAIL_UNAVAILABLE' });
});

test('SMTP failure after readiness cannot become simulated success', async () => {
  const service = loadService(smtp);
  expect(await service.checkDeliveryAvailability()).toEqual({ available: true });
  mockSendMail.mockRejectedValue(new Error('private provider response'));
  expect(await service.sendEmail(message)).toEqual({ success: false, error: 'EMAIL_SEND_FAILED' });
  expect(await service.sendGuestReservationConfirmationEmail({ ...guestSlot, isReminder: true }))
    .toEqual({ success: false, error: 'EMAIL_SEND_FAILED' });
  expect(await service.sendGuestReservationReminderEmail({ ...guestSlot, reminderDay: 'today' }))
    .toEqual({ success: false, error: 'EMAIL_SEND_FAILED' });
});

test('a transport that accepts no recipients is not successful', async () => {
  const service = loadService(smtp);
  mockSendMail.mockResolvedValue({ accepted: [], rejected: ['test@example.com'] });
  expect(await service.sendEmail(message)).toEqual({ success: false, error: 'EMAIL_REJECTED' });
  expect(await service.sendGuestReservationConfirmationEmail({ ...guestSlot, isReminder: true }))
    .toEqual({ success: false, error: 'EMAIL_REJECTED' });
  expect(await service.sendGuestReservationReminderEmail({ ...guestSlot, reminderDay: 'today' }))
    .toEqual({ success: false, error: 'EMAIL_REJECTED' });
});

test.each(['tomorrow', 'today'])('guest reminder %s reuses the receipt with full safe context', async reminderDay => {
  const service = loadService(smtp);
  expect(await service.sendGuestReservationReminderEmail({
    ...guestSlot, reminderDay, slotTime: '14:00 - 15:00', dishTitle: 'Pasta <bake>', confirmed: true,
  })).toEqual({ success: true, messageId: 'smtp-id' });
  const reminder = mockSendMail.mock.calls.at(-1)[0];
  expect(reminder.subject).toBe(`Reminder: Meals & help ${reminderDay}`);
  expect(reminder.html).toContain('Your Slot Reminder');
  expect(reminder.html).toContain('Pasta &lt;bake&gt;');
  expect(reminder.text).toContain('Time: 14:00 - 15:00');
  expect(reminder.text).toContain('Type: Home-cooked meal\nBring: Pasta <bake>');
  expect(reminder.text).toContain('View Support Train:');
  expect(reminder.html).toContain('/support-trains/train');
});

test('takeout reminder names the restaurant and includes an already shared address', async () => {
  const service = loadService(smtp);
  await service.sendGuestReservationReminderEmail({
    ...guestSlot, reminderDay: 'today', contributionMode: 'takeout', dishTitle: 'unused dish',
    restaurantName: 'Noodles & more', guestAddressSharedAt: '2026-10-03T20:00:00Z',
    addressLabel: '123 <Shared> St\nCamas, WA', confirmed: true,
  });
  const reminder = mockSendMail.mock.calls.at(-1)[0];
  expect(reminder.html).toContain('Noodles &amp; more');
  expect(reminder.html).toContain('123 &lt;Shared&gt; St<br>Camas, WA');
  expect(reminder.text).toContain('Drop-off address:\n123 <Shared> St\nCamas, WA');
  expect(reminder.text).not.toContain('unused dish');
  expect(reminder.text).not.toContain('will share exact delivery details');
});

test('unshared address is omitted even if supplied to the reminder wrapper', async () => {
  const service = loadService(smtp);
  await service.sendGuestReservationReminderEmail({
    ...guestSlot, reminderDay: 'tomorrow', addressLabel: 'private address sentinel',
  });
  const reminder = mockSendMail.mock.calls.at(-1)[0];
  expect(`${reminder.html}\n${reminder.text}`).not.toContain('private address sentinel');
  expect(reminder.text).toContain('The organizer will share exact delivery details');
});

test.each(['accepted', 'preview', 'failed'])('email %s logs no recipient, subject, address, link or raw provider response', async status => {
  const service = loadService(status === 'preview'
    ? { NODE_ENV: 'test', EMAIL_DELIVERY_MODE: 'log' } : smtp);
  if (status === 'failed') mockSendMail.mockRejectedValue(new Error('private response test@example.com /support-trains/train'));
  await service.sendGuestReservationReminderEmail({
    ...guestSlot, reminderDay: 'today', guestAddressSharedAt: '2026-10-03T20:00:00Z',
    addressLabel: 'private address sentinel',
  });
  const logger = require('../../utils/logger');
  const logs = JSON.stringify([logger.info.mock.calls, logger.error.mock.calls, logger.debug.mock.calls]);
  for (const forbidden of ['test@example.com', 'Meals & help', 'private address sentinel', '/support-trains/train', 'private response']) {
    expect(logs).not.toContain(forbidden);
  }
});

test('transport construction failure fails closed', async () => {
  const service = loadService(smtp);
  jest.resetModules();
  mockCreateTransport.mockImplementation(() => { throw new Error('bad config'); });
  const broken = require('../../services/emailService');
  expect(await broken.sendEmail(message)).toEqual({ success: false, error: 'EMAIL_UNAVAILABLE' });
  expect(await broken.checkDeliveryAvailability()).toMatchObject({ available: false });
  expect(service).toBeDefined();
});
