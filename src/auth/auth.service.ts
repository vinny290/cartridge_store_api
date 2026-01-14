/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon from 'argon2';
import { PrismaService } from '../prisma/prisma.service';

import { AuthDto } from './dtos';
import { JwtPayload, Tokens } from './types';
import { PrismaClientKnownRequestError } from 'prisma/__generated__/runtime/library';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private config: ConfigService,
  ) {}

  async register(dto: AuthDto): Promise<Tokens> {
    try {
      if (!dto.login) {
        throw new BadRequestException({
          message: 'Ошибка регистрации',
          details: 'Login обязателен для заполнения',
          errorCode: 'LOGIN_REQUIRED',
        });
      }

      if (!dto.password) {
        throw new BadRequestException({
          message: 'Ошибка регистрации',
          details: 'Пароль обязателен для заполнения',
          errorCode: 'PASSWORD_REQUIRED',
        });
      }

      const hashedPassword = await argon.hash(dto.password);

      const user = await this.prisma.user
        .create({
          data: {
            password: hashedPassword,
            login: dto.login,
            role: dto.role || 'Admin',
          },
        })
        .catch((error) => {
          if (
            error instanceof PrismaClientKnownRequestError &&
            error.code === 'P2002'
          ) {
            throw new ForbiddenException({
              message: 'Регистрация невозможна',
              details: 'Пользователь с таким login уже существует',
              errorCode: 'login_EXISTS',
            });
          }
          this.logger.error('Registration error', error.stack);
          throw new InternalServerErrorException({
            message: 'Ошибка при регистрации',
            details: 'Попробуйте позже или обратитесь в поддержку',
            errorCode: 'REGISTRATION_FAILED',
          });
        });

      const tokens = await this.getTokens(user.id, user.login, user.role);
      await this.updateRtHash(user.id, tokens.refresh_token);

      return tokens;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }
      this.logger.error('Unexpected registration error', error.stack);
      throw new InternalServerErrorException({
        message: 'Неизвестная ошибка при регистрации',
        details: 'Попробуйте позже или обратитесь в поддержку',
        errorCode: 'UNKNOWN_REGISTRATION_ERROR',
      });
    }
  }

  async login(dto: AuthDto): Promise<Tokens> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { login: dto.login },
      });

      if (!user) {
        throw new ForbiddenException({
          message: 'Ошибка входа',
          details: 'Неверный login или пароль',
          errorCode: 'INVALID_CREDENTIALS',
        });
      }

      const passwordMatches = await argon.verify(user.password, dto.password);
      if (!passwordMatches) {
        throw new ForbiddenException({
          message: 'Ошибка входа',
          details: 'Неверный login или пароль',
          errorCode: 'INVALID_CREDENTIALS',
        });
      }

      const tokens = await this.getTokens(user.id, user.login, user.role);
      await this.updateRtHash(user.id, tokens.refresh_token);

      return tokens;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      this.logger.error('Login error', error.stack);
      throw new InternalServerErrorException({
        message: 'Ошибка при входе',
        details: 'Попробуйте позже или обратитесь в поддержку',
        errorCode: 'LOGIN_FAILED',
      });
    }
  }

  async logout(userId: number): Promise<boolean> {
    try {
      await this.prisma.user.updateMany({
        where: { id: userId, passwordRt: { not: null } },
        data: { passwordRt: null },
      });
      return true;
    } catch (error) {
      this.logger.error(`Logout error for user ${userId}`, error.stack);
      throw new InternalServerErrorException({
        message: 'Ошибка при выходе',
        details: 'Не удалось завершить сеанс',
        errorCode: 'LOGOUT_FAILED',
      });
    }
  }

  async refreshTokens(refreshToken: string): Promise<Tokens> {
    try {
      let payload: JwtPayload;
      try {
        payload = this.jwtService.verify(refreshToken, {
          secret: this.config.get<string>('RT_SECRET'),
        });
      } catch {
        throw new ForbiddenException({
          message: 'Недействительный токен',
          details: 'Токен обновления недействителен или просрочен',
          errorCode: 'INVALID_REFRESH_TOKEN',
        });
      }

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
      });
      if (!user || !user.passwordRt) {
        throw new ForbiddenException({
          message: 'Доступ запрещен',
          details: 'Пользователь не найден или сеанс завершен',
          errorCode: 'SESSION_EXPIRED',
        });
      }

      const rtMatches = await argon.verify(user.passwordRt, refreshToken);
      if (!rtMatches) {
        throw new ForbiddenException({
          message: 'Доступ запрещен',
          details: 'Несоответствие токена обновления',
          errorCode: 'TOKEN_MISMATCH',
        });
      }

      const tokens = await this.getTokens(user.id, user.login, user.role);
      await this.updateRtHash(user.id, tokens.refresh_token);
      return tokens;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      this.logger.error('Ошибка обновления refresh токена', error.stack);
      throw new InternalServerErrorException({
        message: 'Ошибка обновления refresh токена',
        details: 'Попробуйте позже или обратитесь в поддержку',
        errorCode: 'REFRESH_FAILED',
      });
    }
  }

  async updateRtHash(userId: number, rt: string): Promise<void> {
    try {
      const hash = await argon.hash(rt);
      await this.prisma.user.update({
        where: { id: userId },
        data: { passwordRt: hash },
      });
    } catch (error) {
      this.logger.error(
        `Ошибка обновления RT hash для пользователя: ${userId}`,
        error.stack,
      );
      throw new InternalServerErrorException({
        message: 'Ошибка обновления сессии',
        details: 'Не удалось сохранить токен обновления',
        errorCode: 'SESSION_UPDATE_FAILED',
      });
    }
  }

  async getTokens(
    userId: number,
    login: string,
    role: 'Admin' | 'User',
  ): Promise<Tokens> {
    try {
      const jwtPayload: JwtPayload = { sub: userId, login, role };
      const [at, rt] = await Promise.all([
        this.jwtService.signAsync(jwtPayload, {
          secret: this.config.get<string>('AT_SECRET'),
          expiresIn: '15m',
        }),
        this.jwtService.signAsync(jwtPayload, {
          secret: this.config.get<string>('RT_SECRET'),
          expiresIn: '7d',
        }),
      ]);
      return { access_token: at, refresh_token: rt, userId, role };
    } catch (error) {
      this.logger.error('Token generation error', error.stack);
      throw new InternalServerErrorException({
        message: 'Ошибка генерации токенов',
        details: 'Не удалось создать токены доступа',
        errorCode: 'TOKEN_GENERATION_FAILED',
      });
    }
  }
}
