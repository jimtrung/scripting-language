import { HttpException, HttpStatus } from '@nestjs/common';
import { getClientIp, logSecurityEvent } from './security-logger';

/**
 * Global exception filter that guarantees safe, consistent JSON error responses
 * and prevents leaking stack traces or internal database errors to clients.
 */
export class AllExceptionsFilter {
  catch(exception, host) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload =
        typeof body === 'string'
          ? { statusCode: status, message: body }
          : { statusCode: status, ...body };
      return response.status(status).json(payload);
    }

    // Handle Multer upload limit errors cleanly
    if (exception && exception.name === 'MulterError') {
      const isTooLarge = exception.code === 'LIMIT_FILE_SIZE';
      const status = isTooLarge
        ? HttpStatus.PAYLOAD_TOO_LARGE
        : HttpStatus.BAD_REQUEST;
      return response.status(status).json({
        statusCode: status,
        message: isTooLarge
          ? 'Uploaded file exceeds maximum allowed size'
          : 'Invalid multipart file upload',
      });
    }

    logSecurityEvent(
      'unhandled_exception',
      {
        ip: getClientIp(request),
        method: request?.method,
        path: request?.originalUrl || request?.url,
        errorName: exception?.name || 'Error',
        errorCode: exception?.code || null,
      },
      'high',
    );

    return response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    });
  }
}
