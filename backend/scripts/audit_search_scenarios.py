"""Read-only search scenarios using local stored credentials; no records added.

Run with manage.py shell. Emits only safe search/pagination summaries.
External API quota and ordinary search cache/rate-limit counters are used.
"""
import json
from django.contrib.auth import get_user_model
from django.test import RequestFactory
from apps.media.api import search

request = RequestFactory().get('/api/media/search')
request.user = get_user_model().objects.get(username='test')
cases = [('movie', 'love'), ('tv', 'love'), ('anime', '진격의 거인'),
         ('manga', '체인소맨'), ('game', 'Final Fantasy'), ('book', '채식주의자'),
         (None, '원피스'), ('movie', '기생충'), ('tv', '오징어 게임'),
         ('manga', '원피스'), ('book', 'The Hobbit'),
         ('game', 'Elden Ring'), ('movie', 'zzqxx987654321noresult')]
for category, query in cases:
    try:
        payload = search(request, query, category)
        print(json.dumps({'category': category or 'all', 'query': query,
              'count': len(payload['results']),
              'providers': sorted({r['provider_key'] for r in payload['results']}),
              'categories': sorted({r.get('library_category') or r['media_type'] for r in payload['results']}),
              'failed_providers': [p['provider_key'] for p in payload['problems']],
              'pagination': payload['pagination']}, ensure_ascii=False), flush=True)
        if query in ('체인소맨', 'Final Fantasy', '원피스') and payload['pagination']['has_next']:
            next_payload = search(request, query, category, page=2)
            print(json.dumps({'category': category or 'all', 'query': query, 'step': 'next',
                  'count': len(next_payload['results']), 'pagination': next_payload['pagination'],
                  'failed_providers': [p['provider_key'] for p in next_payload['problems']]}, ensure_ascii=False), flush=True)
    except Exception as error:
        print(json.dumps({'category': category or 'all', 'query': query, 'error_type': type(error).__name__}), flush=True)
