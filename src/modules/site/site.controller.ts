import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { SiteService } from './site.service';

/** Read-only data for the public website. */
@Public()
@Controller('public')
export class SiteController {
  constructor(private readonly siteService: SiteService) {}

  /** Published books, authors, readers and years in business. */
  @Get('stats')
  getStats() {
    return this.siteService.getStats();
  }

  /** Phone, email, address and links for the contact page. */
  @Get('contact-info')
  getContactInfo() {
    return this.siteService.getContactInfo();
  }
}
