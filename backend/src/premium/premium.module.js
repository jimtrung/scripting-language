import { Global, Module } from '@nestjs/common';
import { EntitlementService } from './entitlement.service';
import { PaymentService } from './payment.service';
import { SubscriptionService } from './subscription.service';
import { PremiumJobsService } from './premium-jobs.service';
import { SubscriptionController } from './subscription.controller';
import { PaymentController } from './payment.controller';
import { AdminPremiumController } from './admin-premium.controller';

@Global()
@Module({
  controllers: [
    SubscriptionController,
    PaymentController,
    AdminPremiumController,
  ],
  providers: [
    EntitlementService,
    PaymentService,
    SubscriptionService,
    PremiumJobsService,
  ],
  exports: [
    EntitlementService,
    PaymentService,
    SubscriptionService,
  ],
})
export class PremiumModule {}
