"""Real uvicorn/Windows companion lifecycle on isolated loopback ports; never arms input."""
import json
import socket
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import httpx
import uvicorn
from websockets.sync.client import connect
from websockets.exceptions import ConnectionClosed
from backend.app import create_app

def wait(predicate):
    deadline = time.monotonic()+10
    while time.monotonic()<deadline:
        if predicate(): return
        time.sleep(.05)
    raise AssertionError('Lifecycle condition timed out')

def start():
    with socket.socket() as probe:
        probe.bind(('127.0.0.1',0)); port=probe.getsockname()[1]
    app=create_app()
    server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=port,log_level='error'))
    thread=threading.Thread(target=server.run)
    thread.start(); wait(lambda:server.started)
    return app,server,thread,port

def stop(server,thread):
    server.should_exit=True
    thread.join(10)
    assert not thread.is_alive(), 'Server failed to shut down'

evidence={}
app,server,thread,port=start()
old_token=app.state.token
try:
    root=f'http://127.0.0.1:{port}'
    assert httpx.get(root+'/api/health').status_code==200
    assert old_token not in httpx.get(root+'/api/health').text
    assert httpx.get(root+'/api/status').status_code==401
    assert '<html' in httpx.get(root).text
    evidence['startup_static_frontend_and_protected_status']=True
    for attempt in range(3):
        with connect(f'ws://127.0.0.1:{port}/ws',origin='http://localhost:5173') as ws:
            ws.send(json.dumps({'type':'auth','token':old_token}))
            ready=json.loads(ws.recv())
            assert ready['type']=='ready' and ready['enabled'] is False
            ws.send(json.dumps({'type':'preview','visible':True}))
            preview=json.loads(ws.recv())
            assert preview['type']=='preview_status' and not preview.get('error')
        wait(lambda:not app.state.active)
    evidence['same_token_reconnect_and_native_preview_teardown']=True
    with connect(f'ws://127.0.0.1:{port}/ws',origin='http://localhost:5173') as ws:
        ws.send(json.dumps({'type':'auth','token':old_token})); assert json.loads(ws.recv())['type']=='ready'
        stop(server,thread)
        assert app.state.session is None and not app.state.active
        try: ws.recv(); raise AssertionError('Connection survived shutdown')
        except ConnectionClosed: pass
    evidence['shutdown_with_connected_client']=True
finally:
    stop(server,thread)
app,server,thread,port=start()
try:
    assert app.state.token!=old_token
    with connect(f'ws://127.0.0.1:{port}/ws',origin='http://localhost:5173') as ws:
        ws.send(json.dumps({'type':'auth','token':old_token}))
        try: ws.recv(); raise AssertionError('Old token was accepted')
        except ConnectionClosed as error: assert error.rcvd.code==1008
    evidence['restart_invalidates_old_token']=True
finally: stop(server,thread)
Path('artifacts/audit/lifecycle.json').write_text(json.dumps(evidence,indent=2),encoding='utf-8')
print(json.dumps(evidence))
