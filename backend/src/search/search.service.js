import { Injectable, Dependencies } from '@nestjs/common';
import { TrackService } from '../track/track.service';
import { ArtistService } from '../artist/artist.service';

@Injectable()
@Dependencies(TrackService, ArtistService)
export class SearchService {
  constructor(trackService, artistService) {
    this.trackService = trackService;
    this.artistService = artistService;
  }

  async search(query) {
    const tracks = await this.trackService.search(query);
    const artists = await this.artistService.findAll(1, 50);
    const q = (query || '').toLowerCase();
    const matchedArtists = artists.filter((a) =>
      a.name.toLowerCase().includes(q),
    );

    return {
      query,
      tracks,
      artists: matchedArtists,
      albums: [],
    };
  }
}

