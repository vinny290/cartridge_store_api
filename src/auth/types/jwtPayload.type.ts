export interface JwtPayload {
  sub: number;
  login: string;
  role: 'Admin' | 'User';
  iat?: number;
  exp?: number;
}
