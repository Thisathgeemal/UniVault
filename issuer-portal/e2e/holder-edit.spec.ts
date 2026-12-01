/**
 * Changing a holder record, and photographs, against the real backend and in a real browser:
 *   - an officer changes an employee's designation → reissue notice → the reissue shows the difference → the old
 *     credential is Replaced (no wallet needed) → the change history names the field;
 *   - a second tab that edits an older version is refused and can reload;
 *   - a photo with EXIF (position included) at registration: reduced, under the schema's limit, without metadata.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const API = process.env.E2E_API_BASE_URL ?? 'http://localhost:4100/api/v1';
const OFFICER = 'officer@serendib-trading.example';
/** Used by credentials.spec.ts. */
const TAKEN = ['STC-00003', 'STC-00005'];

async function signInTo(page: Page, path: string, email = OFFICER) {
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function api<T>(page: Page, path: string): Promise<T> {
  const token = await page.evaluate(() => sessionStorage.getItem('univault.issuer-portal.token'));
  const res = await page.request.get(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(200);
  return (await res.json()) as T;
}

interface Holder {
  id: string;
  version: number;
  claims: Record<string, unknown>;
  changes: { changedFields: string[] }[];
}
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

test('officer changes a designation, reissues with the difference shown, and the old credential is Replaced', async ({
  page,
}) => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
  await signInTo(page, '/credentials');
  await expect(page.getByRole('heading', { level: 1, name: 'Credentials' })).toBeVisible();
  const { credentials } = await api<{
    credentials: { id: string; holder: { id: string; externalRef: string; fullName: string } }[];
  }>(page, '/credentials?effectiveStatus=valid&limit=100');
  const credential = credentials.filter((c) => !TAKEN.includes(c.holder.externalRef)).at(-1)!;
  const { holder } = credential;
  const before = await api<Holder>(page, `/holders/${holder.id}`);
  const oldDesignation = String(before.claims.designation);

  await page.goto(`/holders/${holder.id}`);
  await page.getByRole('link', { name: 'Edit details' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: `Edit details of ${holder.fullName}` }),
  ).toBeVisible();
  await expect(field(page, 'Employee ID')).toHaveValue(holder.externalRef);
  await expect(field(page, 'Employee ID')).not.toBeEditable();
  await field(page, 'Designation').fill('Head of E2E Testing');
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page).toHaveURL(`/holders/${holder.id}`);
  await expect(
    page.getByText(
      'This holder has an active credential with the old details. Reissue it to update their wallet.',
    ),
  ).toBeVisible();
  const history = page.getByRole('list', { name: 'Change history' }).getByRole('listitem').first();
  await expect(history).toContainText('Designation');
  await expect(history).toContainText('Changed by Serendib Trading Company (Demo) Officer');
  const after = await api<Holder>(page, `/holders/${holder.id}`);
  expect(after.version).toBe(before.version + 1);
  expect(after.changes[0]!.changedFields).toEqual(['designation']);

  await page.getByRole('link', { name: 'Reissue credential' }).click();
  await expect(page).toHaveURL(`/credentials/${credential.id}/reissue?reason=details_changed`);
  await expect(page.getByRole('combobox', { name: /Reason/ })).toHaveValue('details_changed');
  const changed = page
    .getByRole('table', { name: 'Current credential and its replacement, field by field' })
    .locator('tr[data-changed="true"]');
  await expect(changed).toHaveCount(1);
  await expect(changed).toContainText(oldDesignation);
  await expect(changed).toContainText('Head of E2E Testing');

  await page
    .getByRole('checkbox', {
      name: 'I confirm these details were checked against the original documents',
    })
    .check();
  await page.getByRole('button', { name: 'Reissue credential' }).click();
  await expect(page).toHaveURL(/\/credentials\/[0-9a-f-]{36}\/offer$/);

  await page.goto(`/credentials/${credential.id}`);
  await expect(page.getByText('Replaced', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Replaced by a reissued credential')).toBeVisible();
});

test('an edit of an older version is refused; Reload shows the latest one', async ({
  page,
  context,
}) => {
  await signInTo(page, '/holders?q=STC-00001');
  await page
    .getByRole('table', { name: 'Holder records' })
    .getByRole('row')
    .nth(1)
    .getByRole('link')
    .first()
    .click();
  await page.getByRole('link', { name: 'Edit details' }).click();
  const url = page.url();
  await expect(field(page, 'Department')).not.toHaveValue('');

  // Somebody else, in another window, changes the same record first
  const other = await context.newPage();
  await signInTo(other, new URL(url).pathname, 'admin@serendib-trading.example');
  await field(other, 'Department').fill('Audit');
  await other.getByRole('button', { name: 'Save changes' }).click();
  await expect(other.getByRole('link', { name: 'Edit details' })).toBeVisible();
  await other.close();

  await field(page, 'Work location').fill('Kandy Branch');
  await page.getByRole('button', { name: 'Save changes' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'Someone else changed this record' });
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Reload' }).click();
  await expect(field(page, 'Department')).toHaveValue('Audit');
  await field(page, 'Work location').fill('Kandy Branch');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Kandy Branch')).toBeVisible();
});

/** A noisy photo, larger than the limit in every way, as bytes of a JPEG. */
const noisyJpeg = (page: Page) =>
  page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 2000;
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < image.data.length; i += 1) {
      image.data[i] = i % 4 === 3 ? 255 : (Math.random() * 256) | 0;
    }
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob>((done) =>
      canvas.toBlob((b) => done(b!), 'image/jpeg', 0.9),
    );
    return [...new Uint8Array(await blob.arrayBuffer())];
  });

test('a photo at registration: EXIF and position are gone, it fits the limit, and it can be removed', async ({
  page,
}) => {
  await signInTo(page, '/holders/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Register employee' })).toBeVisible();

  const jpeg = Buffer.from(await noisyJpeg(page));
  const exif = Buffer.from('Exif\0\0GPSLatitude 6.9271 N GPSLongitude 79.8612 E', 'latin1');
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff]),
    exif,
  ]);
  const photo = Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
  expect(photo.includes('GPSLatitude')).toBe(true);
  expect(photo.length).toBeGreaterThan(200_000);

  const input = page.getByLabel('Photograph', { exact: true });
  await input.setInputFiles({
    name: 'cv.pdf',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('%PDF-1.7'),
  });
  await expect(page.getByText('Choose a JPEG or PNG image.')).toBeVisible();
  await input.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect(page.getByRole('img', { name: 'The chosen photograph' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove photograph' }).click();
  await expect(page.getByText('No photograph.')).toBeVisible();
  await input.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect(page.getByText(/^Photograph ready: \d+ KB\.$/)).toBeVisible();

  await field(page, 'Full name').fill('Photo E2E Person');
  await field(page, 'Employee ID').fill('STC-PH0077');
  await field(page, 'Designation').fill('Photographer');
  await field(page, 'Department').fill('Media');
  await page.getByRole('combobox', { name: 'Employment type' }).selectOption('permanent');
  await page.getByLabel(/^Date of joining/).fill('2024-02-01');
  await page.getByRole('button', { name: 'Register holder' }).click();
  await expect(page.getByRole('img', { name: 'Photograph of Photo E2E Person' })).toBeVisible();

  const id = new URL(page.url()).pathname.split('/').pop()!;
  const { claims } = await api<Holder>(page, `/holders/${id}`);
  const portrait = String(claims.portrait);
  expect(portrait).toMatch(/^data:image\/jpeg;base64,\/9j\//);
  expect(portrait.length).toBeLessThanOrEqual(54_639);
  const stored = Buffer.from(portrait.split(',')[1]!, 'base64');
  for (const trace of ['Exif', 'GPS', '6.9271', 'http://ns.adobe.com']) {
    expect(stored.includes(trace), trace).toBe(false);
  }
  const size = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return Math.max(image.naturalWidth, image.naturalHeight);
  }, portrait);
  expect(size).toBeLessThanOrEqual(480);
  expect(size).toBeGreaterThanOrEqual(240);
});
