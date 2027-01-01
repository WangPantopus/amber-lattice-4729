const express = require('express');
const request = require('supertest');
const db = require('./__mocks__/supabaseAdmin');

jest.mock('../utils/homePermissions', () => ({ checkHomePermission: jest.fn() }));
jest.mock('../services/s3Service', () => ({
  uploadToS3: jest.fn(), generateS3Key: jest.fn(), generateOpaqueS3Key: jest.fn(), deleteFromS3: jest.fn(),
  createPrivateGigCompletionFile: jest.fn(),
}));
const s3 = require('../services/s3Service');

const { checkHomePermission } = require('../utils/homePermissions');
const router = require('../routes/files');
const app = express();
app.use(express.json());
app.use('/api/files', router);

const homeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userId = 'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa';
const ownerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const upload = jest.fn();
const storageFrom = jest.fn();

function postFile(visibility = 'private', fileType = 'home_document') {
  return request(app).post(`/api/files/home/${homeId}`)
    .field('fileType', fileType).field('visibility', visibility)
    .attach('file', Buffer.from('synthetic home document'), 'house-rules.txt');
}

beforeEach(() => {
  db.resetTables();
  db.seedTable('Home', [{ id: homeId, owner_id: ownerId, occupants: [{ user_id: userId }] }]);
  db.seedTable('File', [
    { id: 'private-file', home_id: homeId, visibility: 'private', is_deleted: false, file_url: 'private-document' },
    { id: 'public-file', home_id: homeId, visibility: 'public', is_deleted: false },
    { id: 'shared-file', home_id: homeId, visibility: 'shared', is_deleted: false },
    { id: 'deleted-file', home_id: homeId, visibility: 'public', is_deleted: true },
    { id: 'other-home-file', home_id: 'other-home', visibility: 'public', is_deleted: false },
  ]);
  checkHomePermission.mockResolvedValue({ hasAccess: false, isOwner: false, occupancy: null });
  db.setRpcMock(async () => ({ data: { canUpload: true }, error: null }));
  upload.mockResolvedValue({ data: {}, error: null });
  storageFrom.mockReturnValue({
    upload,
    createSignedUrl: jest.fn().mockResolvedValue({ data: { signedUrl: 'https://storage.example/private' }, error: null }),
    getPublicUrl: jest.fn().mockReturnValue({ data: { publicUrl: 'https://storage.example/public' } }),
  });
  db.storage = { from: storageFrom };
});

afterEach(() => { jest.restoreAllMocks(); delete db.storage; });

describe('Home document permissions', () => {
  test.each([
    ['former occupant', null],
    ['current occupant without docs.manage', { user_id: userId, is_active: true }],
  ])('denies private listing to a %s despite the Home relation', async (_label, occupancy) => {
    checkHomePermission.mockResolvedValue({ hasAccess: false, isOwner: false, occupancy });
    const from = jest.spyOn(db, 'from');
    const response = await request(app).get(`/api/files/home/${homeId}?visibility=private`);
    expect(response.status).toBe(403);
    expect(response.body.files).toBeUndefined();
    expect(from.mock.calls.some(([table]) => table === 'File')).toBe(false);
    expect(checkHomePermission).toHaveBeenCalledWith(homeId, userId, 'docs.manage');
  });

  test.each([false, true])('allows docs.manage for a permitted member (owner=%s)', async (isOwner) => {
    checkHomePermission.mockResolvedValue({ hasAccess: true, isOwner });
    const response = await request(app).get(`/api/files/home/${homeId}?visibility=private`);
    expect(response.status).toBe(200);
    expect(response.body.files.map(file => file.id)).toEqual(['private-file']);
  });

  test.each(['', '?visibility=public'])('keeps explicitly public files available to authenticated visitors: %s', async (query) => {
    const response = await request(app).get(`/api/files/home/${homeId}${query}`);
    expect(response.status).toBe(200);
    expect(response.body.files.map(file => file.id)).toEqual(['public-file']);
  });

  test.each(['shared', 'unknown', 'private&visibility=public'])('rejects unsupported or ambiguous visibility: %s', async (visibility) => {
    const from = jest.spyOn(db, 'from');
    const response = await request(app).get(`/api/files/home/${homeId}?visibility=${visibility}`);
    expect(response.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  test('returns a retryable error when the private access check fails', async () => {
    checkHomePermission.mockResolvedValue({ hasAccess: false, isOwner: false, readFailed: true });
    const response = await request(app).get(`/api/files/home/${homeId}?visibility=private`);
    expect(response.status).toBe(503);
    expect(response.body.files).toBeUndefined();
  });

  test.each([
    ['former occupant', null],
    ['current occupant denied docs.upload', { user_id: userId, is_active: true }],
  ])('denies upload by a %s before storage or file mutation', async (_label, occupancy) => {
    checkHomePermission.mockResolvedValue({ hasAccess: false, isOwner: false, occupancy });
    const before = structuredClone(db.getTable('File'));
    const response = await postFile();
    expect(response.status).toBe(403);
    expect(storageFrom).not.toHaveBeenCalled();
    expect(db.getTable('File')).toEqual(before);
    expect(checkHomePermission).toHaveBeenCalledWith(homeId, userId, 'docs.upload');
  });

  test('returns a retryable error for upload access lookup failure', async () => {
    checkHomePermission.mockResolvedValue({ hasAccess: false, isOwner: false, readFailed: true });
    expect((await postFile()).status).toBe(503);
    expect(storageFrom).not.toHaveBeenCalled();
  });

  test('allows a member with docs.upload to upload a private document', async () => {
    checkHomePermission.mockResolvedValue({ hasAccess: true, isOwner: false });
    const response = await postFile();
    expect(response.status).toBe(201);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(db.getTable('File').at(-1)).toMatchObject({ user_id: userId, home_id: homeId, visibility: 'private' });
  });

  test('keeps public uploads owner-only even with docs.upload', async () => {
    checkHomePermission.mockResolvedValue({ hasAccess: true, isOwner: false });
    expect((await postFile('public')).status).toBe(403);
    expect(storageFrom).not.toHaveBeenCalled();
  });

  test('allows a permitted owner to upload a public file', async () => {
    checkHomePermission.mockResolvedValue({ hasAccess: true, isOwner: true });
    expect((await postFile('public')).status).toBe(201);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  test('reports an absent public home without exposing any files', async () => {
    db.seedTable('Home', []);
    expect((await request(app).get(`/api/files/home/${homeId}`)).status).toBe(404);
  });

  test('reports a public home lookup failure as retryable', async () => {
    jest.spyOn(db, 'from').mockImplementation(() => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: null, error: { message: 'timeout' } }),
      single: async () => ({ data: null, error: { message: 'timeout' } }),
    }) }) }));
    expect((await request(app).get(`/api/files/home/${homeId}`)).status).toBe(503);
  });
});


test('the legacy Home listing excludes byte-contract documents with separate visibility rules', async () => {
  checkHomePermission.mockResolvedValue({ hasAccess: true, isOwner: false });
  db.seedTable('File', [
    { id: 'legacy-private', home_id: homeId, visibility: 'private', is_deleted: false },
    { id: 'sensitive-document', home_id: homeId, visibility: 'private', is_deleted: false,
      metadata: { storage_contract: 'home_document_v1', original_filename: 'restricted.txt' } },
  ]);
  const response = await request(app).get(`/api/files/home/${homeId}?visibility=private`);
  expect(response.status).toBe(200);
  expect(response.body.files.map(file => file.id)).toEqual(['legacy-private']);
});


describe('Existing standalone upload types', () => {
  // Photos and audio carry real headers: the upload checks magic bytes and strips photo metadata.
  let jpeg;
  const m4a = Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0, 0x4d, 0x34, 0x41, 0x20]);
  beforeAll(async () => {
    jpeg = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#888888' } }).jpeg().toBuffer();
  });
  beforeEach(() => {
    s3.generateS3Key.mockImplementation((folder, name, actor) => `${folder}/${actor}/${name}`);
    s3.generateOpaqueS3Key.mockImplementation((folder, name) => `${folder}/${name}`);
    s3.uploadToS3.mockImplementation(async (_bytes, key) => ({ key, url: `https://storage.example/${key}` }));
    s3.deleteFromS3.mockResolvedValue(true);
  });

  test.each([
    [null, 'other', 'general', 'text/plain', 'file.txt'],
    ['general', 'other', 'general', 'text/plain', 'file.txt'],
    ['voice_postscript', 'other', 'voice_postscript', 'audio/m4a', 'voice.m4a'],
    ['gig_photo', 'gig_attachment', 'gig_photo', 'image/jpeg', 'gig.jpg'],
    ['mailbox_unboxing', 'mailbox_attachment', 'mailbox_unboxing', 'image/jpeg', 'mail.jpg'],
    ['gig_attachment', 'gig_attachment', null, 'image/jpeg', 'existing.jpg'],
    ['other', 'other', null, 'application/msword', 'existing.doc'],
  ])('stores existing caller type %s within the existing File schema', async (requested, stored, context, mime, name) => {
    let req = request(app).post('/api/files/upload');
    if (requested) req = req.field('file_type', requested);
    // A .doc is an OLE compound file: its upload is checked for that signature.
    const doc = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);
    const bytes = mime.startsWith('image/') ? jpeg : mime.startsWith('audio/') ? m4a
      : mime === 'application/msword' ? doc : Buffer.from('synthetic standalone attachment');
    const response = await req.attach('file', bytes, { filename: name, contentType: mime });
    expect(response.status).toBe(201);
    expect(db.getTable('File').at(-1)).toMatchObject({
      user_id: userId, file_type: stored, ...(context ? { file_context: context } : {}), visibility: 'private', processing_status: 'completed',
    });
    // A voice postscript goes into a letter, which may go out as a business: its key names no uploader.
    if (requested === 'voice_postscript') expect(s3.generateOpaqueS3Key).toHaveBeenCalledWith('voice-postscripts', name);
    else expect(s3.generateS3Key).toHaveBeenCalledWith('uploads', name, userId);
    expect(response.body.file).toMatchObject({ id: expect.any(String), url: expect.any(String) });
  });

  test('stores verification documents in private storage with no public URL', async () => {
    const previousBucket = process.env.HOME_DOCUMENTS_BUCKET;
    process.env.HOME_DOCUMENTS_BUCKET = 'private-docs';
    db.storage.getBucket = jest.fn().mockResolvedValue({ data: { public: false }, error: null });
    try {
      const response = await request(app).post('/api/files/upload')
        .field('file_type', 'business_verification').field('visibility', 'private')
        .attach('file', Buffer.from('%PDF-1.4 synthetic'), { filename: 'proof.pdf', contentType: 'application/pdf' });
      expect(response.status).toBe(201);
      expect(response.body.file).toEqual({ id: expect.any(String), url: '' });
      expect(s3.uploadToS3).not.toHaveBeenCalled();
      const saved = db.getTable('File').at(-1);
      expect(saved).toMatchObject({
        user_id: userId, file_type: 'other', file_context: 'business_verification', visibility: 'private', file_url: '',
        metadata: { storage_contract: 'business_verification_v1', storage_bucket: 'private-docs' },
      });
      expect(saved.file_path).toMatch(new RegExp(`^business-verification/${userId}/[0-9a-f-]{36}\\.pdf$`));
      expect(storageFrom).toHaveBeenCalledWith('private-docs');
      expect(upload).toHaveBeenCalledWith(saved.file_path, expect.any(Buffer), expect.objectContaining({ upsert: false }));
    } finally {
      if (previousBucket === undefined) delete process.env.HOME_DOCUMENTS_BUCKET;
      else process.env.HOME_DOCUMENTS_BUCKET = previousBucket;
    }
  });

  test('routes completion proof through its gig-bound private contract without public S3 writes', async () => {
    const gigId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const file = { id: 'private-proof', file_url: `/api/gigs/${gigId}/completion-files/private-proof`, mime_type: 'image/jpeg', file_size: 8 };
    s3.createPrivateGigCompletionFile.mockResolvedValue(file);
    const response = await request(app).post('/api/files/upload')
      .field('file_type', 'gig_completion').field('gig_id', gigId)
      .attach('file', jpeg, { filename: 'proof.jpg', contentType: 'image/jpeg' });
    expect(response.status).toBe(201);
    expect(s3.createPrivateGigCompletionFile).toHaveBeenCalledWith(gigId, userId, expect.objectContaining({ originalname: 'proof.jpg' }));
    expect(s3.uploadToS3).not.toHaveBeenCalled();
    expect(s3.generateS3Key).not.toHaveBeenCalled();
    expect(response.body.file).toMatchObject({ id: file.id, url: file.file_url });
  });

  test.each([
    { file_type: 'unknown' }, { visibility: 'shared' }, { file_type: ['other', 'gig_photo'] },
    { visibility: ['private', 'public'] }, { file_type: '__proto__' },
  ])('rejects invalid standalone metadata before provider writes: %j', async fields => {
    const before = structuredClone(db.getTable('File'));
    let req = request(app).post('/api/files/upload');
    for (const [key, value] of Object.entries(fields)) {
      for (const entry of Array.isArray(value) ? value : [value]) req = req.field(key, entry);
    }
    const result = await req.attach('file', Buffer.from('synthetic standalone attachment'), 'file.txt');
    expect(result.status).toBe(400);
    expect(s3.uploadToS3).not.toHaveBeenCalled();
    expect(db.getTable('File')).toEqual(before);
  });
});
