import { Body, Controller, Get, Put } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { CartService } from './cart.service';
import { ReplaceCartDTO } from './dto/cart.dto';

/** The signed-in user's cart, kept in sync by the storefront. */
@Controller('cart')
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  findMine(@CurrentUser() user: AuthUser) {
    return this.cart.findMine(user.id);
  }

  @Put()
  replace(@CurrentUser() user: AuthUser, @Body() dto: ReplaceCartDTO) {
    return this.cart.replace(user.id, dto.items, dto.bundles ?? []);
  }
}
