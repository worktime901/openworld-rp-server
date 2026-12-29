export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }

  static badRequest(code, message) {
    return new ApiError(400, code, message);
  }

  static unauthorized(code = 'unauthorized', message = 'Требуется авторизация.') {
    return new ApiError(401, code, message);
  }

  static forbidden(code = 'forbidden', message = 'Доступ запрещён.') {
    return new ApiError(403, code, message);
  }

  static notFound(code = 'not_found', message = 'Не найдено.') {
    return new ApiError(404, code, message);
  }

  static conflict(code, message) {
    return new ApiError(409, code, message);
  }

  static validation(message) {
    return new ApiError(400, 'validation_error', message);
  }
}
