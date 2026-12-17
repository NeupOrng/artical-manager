import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { ValidationPipe } from '@nestjs/common';
import { AppointAdminDto } from './platform-tenant.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const run = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: AppointAdminDto });

const uuid = '0192f5a0-0000-7000-8000-000000000001';
const invite = { username: 'nina-sato', name: 'Nina', email: 'nina@example.com' };

describe('AppointAdminDto', () => {
  it('accepts authorId alone', async () => {
    await expect(run({ authorId: uuid })).resolves.toMatchObject({ authorId: uuid });
  });

  it('accepts invite alone', async () => {
    const dto = (await run({ invite })) as AppointAdminDto;
    expect(dto.invite).toMatchObject(invite);
  });

  it('rejects both', async () => {
    await expect(run({ authorId: uuid, invite })).rejects.toMatchObject({ status: 400 });
  });

  it('rejects neither', async () => {
    await expect(run({})).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a malformed invite', async () => {
    await expect(run({ invite: { ...invite, email: 'nope' } })).rejects.toMatchObject({ status: 400 });
  });
});
