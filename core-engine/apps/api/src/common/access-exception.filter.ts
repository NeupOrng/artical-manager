import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { AccessServiceUnavailableError } from '@core/author';
import { SiteCredentialsUnavailableError } from '@core/tenant';

/**
 * The permission service (Keto) is unreachable or refused.
 *
 * **503, and never an allow.** Keto is the permission authority (decided
 * 2026-12-17), so when it cannot answer, nothing protected may proceed: the
 * guard throws, this answers "try again". Same reasoning as
 * IdentityExceptionFilter — an integration failed, no rule was broken.
 */
@Catch(AccessServiceUnavailableError, SiteCredentialsUnavailableError)
export class AccessExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AccessExceptionFilter.name);

  catch(error: AccessServiceUnavailableError | SiteCredentialsUnavailableError, host: ArgumentsHost): void {
    this.logger.error(error.message);
    // Hydra (site API credentials) failing is the same kind of event: an Ory
    // service did not answer; no rule was broken.
    const body = error instanceof SiteCredentialsUnavailableError
      ? {
          code: 'CREDENTIALS_UNAVAILABLE',
          message: 'The credentials service did not respond. Try again in a moment.',
        }
      : {
          code: 'ACCESS_UNAVAILABLE',
          message: 'The permission service did not respond. Nothing was changed — try again in a moment.',
        };
    host.switchToHttp().getResponse<Response>().status(HttpStatus.SERVICE_UNAVAILABLE).json({ error: body });
  }
}
