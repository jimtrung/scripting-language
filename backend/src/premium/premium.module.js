import { Global, Module } from '@nestjs/common';
import { EntitlementService } from './entitlement.service';
import { PaymentService } from './payment.service';
import { SubscriptionService } from './subscription.service';
import { FamilyService } from './family.service';
import { StudentVerificationService } from './student-verification.service';
import { PremiumJobsService } from './premium-jobs.service';
import { SubscriptionController } from './subscription.controller';
import { PaymentController } from './payment.controller';
import { FamilyController } from './family.controller';
import { StudentVerificationController } from './student-verification.controller';
import { AdminPremiumController } from './admin-premium.controller';

@Global()
@Module({
  controllers: [
    SubscriptionController,
    PaymentController,
    FamilyController,
    StudentVerificationController,
    AdminPremiumController,
  ],
  providers: [
    EntitlementService,
    PaymentService,
    SubscriptionService,
    FamilyService,
    StudentVerificationService,
    PremiumJobsService,
  ],
  exports: [
    EntitlementService,
    PaymentService,
    SubscriptionService,
    FamilyService,
    StudentVerificationService,
  ],
})
export class PremiumModule {}
