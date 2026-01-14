// auth.guard.ts
import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();

    // Получаем заголовок Authorization
    const authHeader = request.headers.authorization;
    if (!authHeader) {
      throw new UnauthorizedException('Отсутствует заголовок авторизации');
    }

    // Проверяем формат заголовка (ожидается "Bearer <token>")
    const [bearer, token] = authHeader.split(' ');
    if (bearer !== 'Bearer' || !token) {
      throw new UnauthorizedException('Неверный формат токена');
    }

    try {
      // Верификация токена
      // Убедитесь, что переменная окружения NEXT_PUBLIC_AT_SECRET определена
      const decoded = jwt.verify(token, process.env.AT_SECRET!);
      // Добавляем данные из токена в объект пользователя запроса
      request.user = decoded;
      return true;
    } catch (error) {
      throw new UnauthorizedException('Неверный или истекший токен');
    }
  }
}
