import { SetMetadata } from '@nestjs/common';

// @LoginOnly() on a route or controller: an API token isn't enough here, it takes a real login
// (a browser session). Used for managing API tokens: a stolen token mustn't be able to make
// itself a longer-lived or more powerful copy. AccessTokenGuard reads it.
export const LOGIN_ONLY = 'loginOnly';
export const LoginOnly = () => SetMetadata(LOGIN_ONLY, true);
