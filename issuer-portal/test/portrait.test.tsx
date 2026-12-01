/**
 * The photograph of an employee: reduced in the browser to fit the schema, JPEG or PNG by content, no metadata, and the
 * field in the form (choose, preview, remove, problems). jsdom has no image decoder, so the canvas is a stand-in here;
 * e2e/holder-edit.spec.ts does it with a real photo with EXIF in Chromium.
 */
import { JPEG_DATA_URI_PREFIX } from '@univault/claims-validation';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { maxLengthOf } from '../src/holders/form-model.js';
import {
  dataUriBytes,
  encodeWithin,
  fitWithin,
  isJpegOrPng,
  MAX_SOURCE_BYTES,
  PORTRAIT_QUALITIES,
  PORTRAIT_SIDES,
  PortraitError,
  portraitFromFile,
  portraitKilobytes,
  withoutJpegMetadata,
} from '../src/holders/portrait.js';
import { validateClaims } from '../src/holders/validation.js';
import { si } from '../src/i18n/locales/si.js';
import { i18n } from '../src/i18n/index.js';
import { ADMIN, BANK_ADMIN, requests } from './mock-backend.js';
import { renderApp } from './render-app.js';

const LIMIT = maxLengthOf('EmploymentCredential', 'portrait')!;

const segment = (marker: number, content: number[]) => [
  0xff,
  marker,
  ((content.length + 2) >> 8) & 0xff,
  (content.length + 2) & 0xff,
  ...content,
];
const JFIF = segment(
  0xe0,
  [...'JFIF\0'].map((c) => c.charCodeAt(0)),
);
const EXIF = segment(
  0xe1,
  [...'Exif\0\0GPS 6.9271N'].map((c) => c.charCodeAt(0)),
);
const SCAN = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
/** A JPEG as a canvas writes it, `size` bytes of image. */
const jpeg = (size = 0, extra: number[] = []) =>
  new Uint8Array([
    0xff,
    0xd8,
    ...JFIF,
    ...extra,
    ...segment(0xdb, [0]),
    ...SCAN,
    ...Array<number>(size).fill(7),
  ]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const dataUri = (bytes: Uint8Array) => JPEG_DATA_URI_PREFIX + Buffer.from(bytes).toString('base64');
const file = (bytes: Uint8Array, name = 'photo.jpg', type = 'image/jpeg') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type });

/** What the stand-in canvas encodes, by longest side and quality. */
let encoded: (side: number, quality: number) => string;
let drawn: { width: number; height: number; options: unknown }[];
let bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> };
const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };

beforeEach(() => {
  encoded = () => dataUri(jpeg(1000));
  drawn = [];
  bitmap = { width: 3000, height: 4000, close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (_file: File, options: unknown) => {
      drawn.push({ width: 0, height: 0, options });
      return bitmap;
    }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
    type,
    quality,
  ) {
    expect(type).toBe('image/jpeg');
    return encoded(Math.max(this.width, this.height), quality as number);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const problemOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as PortraitError).problem;
  }
  return 'none';
};

describe('reducing a photo', () => {
  it('fits it within the largest side, never enlarges it, and turns it as the camera meant', async () => {
    expect(fitWithin(3000, 4000, 480)).toEqual({ width: 360, height: 480 });
    expect(fitWithin(200, 100, 480)).toEqual({ width: 200, height: 100 });
    expect(fitWithin(10_000, 1, 480)).toEqual({ width: 480, height: 1 });
    const result = await portraitFromFile(file(jpeg()), LIMIT);
    expect(result).toBe(dataUri(jpeg(1000)));
    expect(context.drawImage).toHaveBeenLastCalledWith(bitmap, 0, 0, 360, 480);
    expect(drawn[0]!.options).toEqual({ imageOrientation: 'from-image' });
    expect(bitmap.close).toHaveBeenCalled();
  });

  it('a transparent PNG gets a white background', async () => {
    await portraitFromFile(file(PNG, 'p.png', 'image/png'), LIMIT);
    expect(context.fillStyle).toBe('white');
    expect(context.fillRect).toHaveBeenCalledBefore(context.drawImage);
  });

  it('lowers the quality, then the size, until it fits the schema; the shared validator accepts it', async () => {
    const tried: [number, number][] = [];
    encoded = (side, quality) => {
      tried.push([side, quality]);
      return dataUri(jpeg(side === 400 && quality <= 0.7 ? 39_000 : 60_000));
    };
    const result = await portraitFromFile(file(jpeg()), LIMIT);
    expect(result.length).toBeLessThanOrEqual(LIMIT);
    expect(tried).toEqual([
      ...PORTRAIT_QUALITIES.map((q) => [480, q]),
      [400, 0.9],
      [400, 0.8],
      [400, 0.7],
    ]);
    const claims = {
      employee_id: 'STC-90001',
      full_name: 'Nimesha Perera',
      designation: 'Clerk',
      department: 'Sales',
      employment_type: 'permanent',
      date_of_joining: '2022-03-01',
      portrait: result,
    };
    expect(validateClaims('EmploymentCredential', claims)).toEqual([]);
    expect(portraitKilobytes(result)).toBe(39);
  });

  it('exactly the limit is allowed, one character more is not', () => {
    const at = dataUri(jpeg(1000));
    const size = { width: 10, height: 10 };
    expect(encodeWithin(size, at.length, () => at)).toBe(at);
    expect(() => encodeWithin(size, at.length - 1, () => at)).toThrow(PortraitError);
  });

  it('still too large at the smallest size', async () => {
    encoded = () => dataUri(jpeg(50_000));
    expect(await problemOf(portraitFromFile(file(jpeg()), LIMIT))).toBe('tooLarge');
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledTimes(
      PORTRAIT_SIDES.length * PORTRAIT_QUALITIES.length,
    );
    expect(bitmap.close).toHaveBeenCalled();
  });
});

describe('which files', () => {
  it('JPEG and PNG by content, not by name or type', async () => {
    expect(isJpegOrPng(jpeg())).toBe(true);
    expect(isJpegOrPng(PNG)).toBe(true);
    const text = new TextEncoder().encode('<svg onload="x()"></svg>');
    for (const bytes of [text, new Uint8Array(0), new TextEncoder().encode('%PDF-1.7')]) {
      expect(await problemOf(portraitFromFile(file(bytes), LIMIT))).toBe('type');
    }
    expect(createImageBitmap).not.toHaveBeenCalled();
    // a JPEG with a wrong name is one
    expect(await problemOf(portraitFromFile(file(jpeg(), 'notes.txt', 'text/plain'), LIMIT))).toBe(
      'none',
    );
  });

  it('a very large file is not read', async () => {
    const large = file(jpeg());
    Object.defineProperty(large, 'size', { value: MAX_SOURCE_BYTES + 1 });
    expect(await problemOf(portraitFromFile(large, LIMIT))).toBe('source');
  });

  it('a damaged image, a browser without canvas or without JPEG encoding', async () => {
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('bad'));
    expect(await problemOf(portraitFromFile(file(jpeg()), LIMIT))).toBe('unreadable');
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
    expect(await problemOf(portraitFromFile(file(jpeg()), LIMIT))).toBe('unreadable');
    encoded = () => 'data:image/png;base64,iVBORw0KGgo=';
    expect(await problemOf(portraitFromFile(file(jpeg()), LIMIT))).toBe('unreadable');
  });
});

describe('no metadata', () => {
  it('takes out EXIF, XMP, IPTC, colour profiles and comments, and leaves the rest as it is', () => {
    expect(withoutJpegMetadata(jpeg(50))).toEqual(jpeg(50));
    for (const extra of [EXIF, segment(0xe2, [1]), segment(0xed, [1]), segment(0xfe, [65])]) {
      expect(withoutJpegMetadata(jpeg(50, extra))).toEqual(jpeg(50));
    }
    expect(withoutJpegMetadata(jpeg(50, [...EXIF, ...EXIF, ...segment(0xfe, [])]))).toEqual(
      jpeg(50),
    );
  });

  it('what cannot be read is refused', () => {
    expect(withoutJpegMetadata(PNG)).toBeNull();
    const bad = [
      [0xff, 0xd8, 0xff], // ends too soon
      [0xff, 0xd8, 0xff, 0xe0, 0, 1, 0, 0], // impossible length
      [0xff, 0xd8, 0xff, 0xe0, 0, 2, 1, 2, 3, 4], // no marker
      [0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 1, 2, 3, 4], // longer than the file
    ];
    for (const bytes of bad) expect(withoutJpegMetadata(new Uint8Array(bytes))).toBeNull();
  });

  it('the file’s own bytes are never used: EXIF in, none out', async () => {
    const result = await portraitFromFile(file(jpeg(500, EXIF)), LIMIT);
    const bytes = Buffer.from(dataUriBytes(result));
    for (const trace of ['Exif', 'GPS', '6.9271']) expect(bytes.includes(trace)).toBe(false);
  });

  it('an encoder that keeps metadata changes nothing; one whose answer cannot be read is refused', async () => {
    encoded = () => dataUri(jpeg(100, EXIF));
    expect(await portraitFromFile(file(jpeg()), LIMIT)).toBe(dataUri(jpeg(100)));
    encoded = () => dataUri(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(await problemOf(portraitFromFile(file(jpeg()), LIMIT))).toBe('unreadable');
  });
});

describe('the field', () => {
  const open = async () => {
    const view = renderApp('/holders/new', { signedInAs: ADMIN });
    const input = (await screen.findByLabelText('Photograph')) as HTMLInputElement;
    const group = within(screen.getByRole('group', { name: 'Photograph' }));
    return { ...view, input, group };
  };

  it('a labelled file picker for JPEG and PNG that the keyboard reaches', async () => {
    const { input, user } = await open();
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('accept', 'image/jpeg,image/png');
    expect(input).toHaveAccessibleDescription(/place and camera details are removed/);
    expect(input).not.toHaveAttribute('aria-required');
    expect(screen.getByText('No photograph.')).toHaveAttribute('role', 'status');
    screen.getByRole('textbox', { name: 'Work phone' }).focus();
    await user.tab();
    expect(input).toHaveFocus();
  });

  it('preview with size, then Remove (focus back on the picker); the same file can be chosen again', async () => {
    const { input, user, group } = await open();
    await user.upload(input, file(jpeg()));
    const image = await group.findByRole('img', { name: 'The chosen photograph' });
    expect(image).toHaveAttribute('src', dataUri(jpeg(1000)));
    expect(group.getByRole('status')).toHaveTextContent('Photograph ready: 2 KB.');
    await user.click(group.getByRole('button', { name: 'Remove photograph' }));
    expect(group.queryByRole('img')).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    await user.upload(input, file(jpeg()));
    expect(await group.findByRole('img')).toBeInTheDocument();
  });

  it.each([
    ['type', () => file(new TextEncoder().encode('hello')), 'Choose a JPEG or PNG image.'],
    [
      'tooLarge',
      () => {
        encoded = () => dataUri(jpeg(50_000));
        return file(jpeg());
      },
      'This image could not be made smaller than 40 KB. Choose a simpler or smaller one.',
    ],
    [
      'unreadable',
      () => {
        vi.mocked(createImageBitmap).mockRejectedValue(new Error('bad'));
        return file(jpeg());
      },
      'This image could not be read. Choose another one.',
    ],
  ])('problem: %s', async (_name, make, message) => {
    const { input, user, group } = await open();
    await user.upload(input, make());
    expect(await group.findByRole('alert')).toHaveTextContent(message);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(new RegExp(message));
    expect(group.queryByRole('img')).not.toBeInTheDocument();
  });

  it('a problem keeps the photo that was there, and goes away with the next one', async () => {
    const { input, user, group } = await open();
    await user.upload(input, file(jpeg()));
    await group.findByRole('img');
    await user.upload(input, file(new TextEncoder().encode('hello')));
    expect(await group.findByRole('alert')).toBeInTheDocument();
    expect(group.getByRole('img')).toBeInTheDocument();
    await user.upload(input, file(jpeg()));
    await waitFor(() => expect(group.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('while it is being prepared the form cannot be sent; a removed or left choice is forgotten', async () => {
    let finish: (b: unknown) => void = () => undefined;
    vi.mocked(createImageBitmap).mockImplementation(
      () => new Promise((resolve) => (finish = resolve as never)),
    );
    const { input, user, group, unmount } = await open();
    await user.upload(input, file(jpeg()));
    expect(await group.findByText('Preparing the photograph…')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Register holder' })).toBeDisabled();
    finish(bitmap);
    expect(await group.findByRole('img')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Register holder' })).toBeEnabled();

    await user.upload(input, file(jpeg())); // a second one...
    await user.click(group.getByRole('button', { name: 'Remove photograph' })); // ...removed meanwhile
    finish(bitmap);
    await waitFor(() => expect(bitmap.close).toHaveBeenCalledTimes(2));
    expect(group.queryByRole('img')).not.toBeInTheDocument();

    await user.upload(input, file(jpeg()));
    await group.findByText('Preparing the photograph…');
    unmount();
    finish(bitmap);
  });

  it('is sent as the portrait claim', async () => {
    const { input, user, group } = await open();
    await user.type(screen.getByRole('textbox', { name: 'Full name' }), 'Nimesha Perera');
    await user.type(screen.getByRole('textbox', { name: 'Employee ID' }), 'STC-90077');
    await user.type(screen.getByRole('textbox', { name: 'Designation' }), 'Clerk');
    await user.type(screen.getByRole('textbox', { name: 'Department' }), 'Sales');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Employment type' }),
      'permanent',
    );
    await user.type(screen.getByLabelText(/^Date of joining/), '2022-03-01');
    await user.upload(input, file(jpeg()));
    await group.findByRole('img');
    await user.click(screen.getByRole('button', { name: 'Register holder' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Nimesha Perera' }),
    ).toBeInTheDocument();
    const post = requests.find((r) => r.method === 'POST' && r.path === '/holders')!;
    expect((post.body as { claims: { portrait: string } }).claims.portrait).toBe(
      dataUri(jpeg(1000)),
    );
    // and shown on the record
    expect(screen.getByRole('img', { name: 'Photograph of Nimesha Perera' })).toHaveAttribute(
      'src',
      dataUri(jpeg(1000)),
    );
  }, 15_000);

  it('is not offered to a bank yet, and is in Sinhala too', async () => {
    renderApp('/holders/new', { signedInAs: BANK_ADMIN });
    await screen.findByRole('heading', { level: 1, name: 'Register customer' });
    expect(screen.queryByLabelText('Photograph')).not.toBeInTheDocument();
  });
  it('Sinhala', async () => {
    const { input } = await open();
    await i18n.changeLanguage('si');
    await waitFor(() => expect(input).toHaveAccessibleName(si.holders.fields.portrait.label));
  });
});
