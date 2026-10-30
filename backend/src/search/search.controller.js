import { Controller, Dependencies, Bind, Get, Query } from '@nestjs/common';
import { SearchService } from './search.service';

@Controller('search')
@Dependencies(SearchService)
export class SearchController {
  constructor(searchService) {
    this.searchService = searchService;
  }

  @Get()
  @Bind(Query('q'), Query('query'))
  async search(query, queryAlt) {
    return this.searchService.search(query || queryAlt || '');
  }
}
