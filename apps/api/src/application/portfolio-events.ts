import { Injectable } from '@nestjs/common';
import type { StreamEventDto } from '@cpa/shared';
import { Subject } from 'rxjs';

/** In-process event bus feeding the server-sent event stream. */
@Injectable()
export class PortfolioEvents {
  private readonly subject = new Subject<StreamEventDto>();
  readonly events$ = this.subject.asObservable();

  emit(event: StreamEventDto) {
    this.subject.next(event);
  }
}
