"""Loopback Ollama fixture for the isolated Playwright server. No real model or account needed."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Thread


class AssistantFixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path in ('/api/tags', '/api/ps'):
            self.reply({'models': [{'name': 'browser-fixture', 'context_length': 32768}]})
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path != '/api/chat':
            self.send_error(404)
            return
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        messages = body['messages']
        # Return only model outputs. The packaged app handles all lookups, permission and writes.
        message = {'role': 'assistant', 'content': 'Finished.'}
        if 'tools' in body:
            system = messages[0]['content']
            question = messages[-1]['content']
            calls = [{'name': 'answer_without_lookup', 'arguments': {}}]
            if (question.startswith('Suggest these changes: ') and '"pendingEdit"' not in system
                    and 'The user skipped further edits' not in system):
                args = json.loads(question.partition(': ')[2])
                calls = [{'name': 'transactions', 'arguments': {'recordId': args['transactionId']}},
                         {'name': 'edit_transaction', 'arguments': args}]
            message.update(content='', tool_calls=[{'function': call} for call in calls])
        self.reply({'message': message, 'done': True})


@contextmanager
def browser_ai(env):
    if env.get('OPEN_FINANCE_LIVE_AI') == 'true':
        yield
        return

    with ThreadingHTTPServer(('127.0.0.1', 0), AssistantFixture) as server:
        env.update(APPLICATION_AI_PROVIDER='ollama', APPLICATION_AI_OLLAMA_MODEL='browser-fixture',
                   APPLICATION_AI_OLLAMA_BASE_URL=f'http://127.0.0.1:{server.server_port}',
                   APPLICATION_AI_OLLAMA_MAX_CONTEXT_TOKENS='32768', OPEN_FINANCE_FIXTURE_AI='true',
                   APPLICATION_AI_CATEGORIZATION_ENABLED='false')
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield
        finally:
            server.shutdown()
            thread.join()
