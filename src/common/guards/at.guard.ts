// src/common/guards/at.guard.ts
import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class AtGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers['authorization'];

    if (isPublic) {
      // Если маршрут публичный:
      if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        // заголовок есть — валидируем токен
        return (await super.canActivate(context)) as boolean;
      }
      // заголовка нет — пропускаем без валидации, request.user останется undefined
      return true;
    }

    // Если не публичный маршрут — обязательная валидация
    return (await super.canActivate(context)) as boolean;
  }

  handleRequest(err: any, user: any, info: any) {
    // Этот метод вызывается только если super.canActivate вызывался (т.е. был заголовок на публичном или обязательный маршрут)
    if (err) {
      throw err;
    }
    if (info) {
      // Токен передан, но невалиден/просрочен → бросаем, чтобы клиент знал
      throw info;
    }
    // user может быть объектом или undefined/null
    return user || null;
  }
}
