import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { ValidationPipe } from '@nestjs/common';
import { UpdateSiteSettingsDto } from './site-settings.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const run = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: UpdateSiteSettingsDto });

describe('UpdateSiteSettingsDto', () => {
  it('accepts name and nicheLabel, trimmed', async () => {
    await expect(run({ name: '  Tech  ', nicheLabel: 'Gadgets' })).resolves.toMatchObject({
      name: 'Tech',
      nicheLabel: 'Gadgets',
    });
  });

  it('rejects domain instead of ignoring it', async () => {
    await expect(run({ name: 'Tech', domain: 'evil.example.com' })).rejects.toMatchObject({ status: 400 });
  });
});
