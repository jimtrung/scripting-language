import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EntitlementService } from './entitlement.service';
import { PaymentService } from './payment.service';
import { SubscriptionService } from './subscription.service';
import { DiscountService } from './discount.service';
import { PremiumJobsService } from './premium-jobs.service';
import { SubscriptionController } from './subscription.controller';
import { PaymentController } from './payment.controller';
import { AdminPremiumController } from './admin-premium.controller';
import { AdminDiscountController, DiscountController } from './discount.controller';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [
    SubscriptionController,
    PaymentController,
    AdminPremiumController,
    AdminDiscountController,
    DiscountController,
  ],
  providers: [
    EntitlementService,
    DiscountService,
    PaymentService,
    SubscriptionService,
    PremiumJobsService,
  ],
  exports: [
    EntitlementService,
    DiscountService,
    PaymentService,
    SubscriptionService,
  ],
})
export class PremiumModule {}
