import type { SimEvent, SimState } from '../sim/sim';

export interface WelcomeMsg {
  t: 'welcome';
  id: number;
}

export interface RoomMsg {
  t: 'room';
  code: string;
  level: number;
}

export interface JoinedMsg {
  t: 'joined';
  code: string;
  level: number;
}

export interface PeerMsg {
  t: 'peer';
  joined: boolean;
}

export interface PeerLeftMsg {
  t: 'peerLeft';
}

export interface StateMsg {
  t: 'state';
  s: SimState;
  i: number;
  e: SimEvent[];
}

export interface InputMsg {
  t: 'input';
  i: number;
}

export interface ErrorMsg {
  t: 'error';
  code: string;
}

export interface RestartMsg {
  t: 'restart';
}

export interface LevelMsg {
  t: 'level';
  n: number;
}

export interface PingMsg {
  t: 'ping';
}

export interface PongMsg {
  t: 'pong';
  ts: number;
}

export type ServerMessage =
  | WelcomeMsg
  | RoomMsg
  | JoinedMsg
  | PeerMsg
  | PeerLeftMsg
  | StateMsg
  | InputMsg
  | ErrorMsg
  | RestartMsg
  | LevelMsg
  | PingMsg
  | PongMsg;

export const ERROR_TEXT: Record<string, string> = {
  bad_json: '消息格式错误',
  server_full: '服务器房间已满，稍后再试',
  no_room: '找不到这个房间码，确认大小写后再试',
  room_full: '这个房间已经有两个人了',
  not_in_room: '你还没有加入房间',
  unknown_type: '未知消息',
};

export function socketUrl(): string {
  const params = new URLSearchParams(location.search);
  const override = params.get('ws');
  if (override) return override;
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/ws`;
}
