export class BlockedError extends Error {
  constructor() {
    super('Wealthsimple blocked the request (Cloudflare). Try again later.');
    this.name = 'BlockedError';
  }
}

export class UnauthenticatedError extends Error {
  constructor() {
    super('Wealthsimple rejected the access token');
    this.name = 'UnauthenticatedError';
  }
}

export class ApiChangedError extends Error {
  constructor() {
    super('Wealthsimple API changed — update the addon');
    this.name = 'ApiChangedError';
  }
}

export class NeedsLoginError extends Error {
  constructor(message = 'Log in again') {
    super(message);
    this.name = 'NeedsLoginError';
  }
}
