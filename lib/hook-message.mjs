import { readsOnly } from './guards/python-reads.mjs';
import { plainRun } from './retell.mjs';
import { commandName } from './guards/destructive.mjs';
import { oneLine } from './util.mjs';

const ACTION = {
  'delete-root': '드라이브나 개인 폴더, 작업 폴더를 담은 상위 폴더까지 지울 수 있어요.',
  'delete-outside': '작업 폴더 밖의 파일이나 폴더를 지우려고 해요.',
  'delete-workspace': '작업 폴더의 파일을 전부 지우려고 해요.',
  'delete-plugin': '다른 플러그인의 설치 폴더를 지우려고 해요.',
  'delete-vcs': '파일을 이전 상태로 되돌릴 때 쓰는 변경 기록을 지우려고 해요.',
  'delete-protected': '보호 폴더의 자료를 지우려고 해요.',
  'delete-unsaved': '파일을 지우면 따로 저장하지 않은 내용이 사라져요.',
  'overwrite-unsaved': '파일을 덮어써서 따로 저장하지 않은 내용이 사라질 수 있어요.',
  'overwrite-protected': '보호 폴더에 있는 원본을 직접 바꾸거나 덮어쓰려고 해요.',
  'move-root': '드라이브 전체나 개인 폴더를 옮기려고 해요.',
  'move-protected': '보호 자료나 파일의 변경 기록을 다른 곳으로 옮기려고 해요.',
  'write-ssh': '다른 컴퓨터에 로그인할 때 쓰는 열쇠나 접속 설정을 바꾸려고 해요.',
  'delete-unresolved': '파일이나 폴더를 지우려고 해요. 무엇을 지울지는 확인 못 했어요.',
  'delete-unknown-target': '삭제 명령이 있어요. 무엇을 지울지는 확인 못 했어요.',
  'git-clean': 'Git에 기록하지 않은 파일을 지우려고 해요.',
  'git-discard': 'Git에 기록하지 않은 수정 내용을 버리려고 해요.',
  'git-reset-hard': '파일을 Git에 기록된 상태로 돌려요. 그 뒤에 고친 내용은 사라질 수 있어요.',
  'git-stash-clear': 'Git에 잠시 따로 보관해 둔 수정 내용을 모두 지우려고 해요.',
  'git-push-force': '공유 중인 변경 기록을 덮어쓰거나 지워서 다른 사람의 작업도 사라질 수 있어요.',
  'git-worktree-remove': '다른 작업 폴더를 지워요. 따로 저장하지 않은 내용도 사라질 수 있어요.',
  'git-rewrite': 'Git에 저장된 변경 기록을 다시 쓰려고 해요.',
  'sql-destroy': '데이터베이스에서 표나 자료를 통째로 지울 수 있어요.',
  'remote-destroy': '인터넷에 있는 자료를 지우거나 운영 중인 서비스를 없앨 수 있어요.',
  'publish': '다른 사람이 볼 수 있도록 외부에 공개하려고 해요.',
  'send-out': '자료를 이 컴퓨터 밖으로 보내려고 해요.',
  'device-write': '저장 장치에 직접 써서 기존 자료를 지울 수 있어요.',
  'disk-format': '디스크를 지우거나 다시 나눠서 안에 든 자료가 사라질 수 있어요.',
  'shred': '기존 내용을 복구할 수 없도록 파일을 덮어쓰려고 해요.',
  'fork-bomb': '프로그램을 끝없이 실행해 컴퓨터가 멈출 수 있어요.',
  'wrapper-definition': '명령 이름에 다른 동작을 연결해요. 나중에 무엇이 실행될지는 확인 못 했어요.',
  'unknown-at-root': '프로그램에 개인 폴더나 드라이브 전체를 지정했어요. 무엇을 바꿀지는 확인 못 했어요.',
  'unread-root': '개인 폴더나 드라이브 전체, 보호 폴더에 접근할 수 있어요. 무엇을 바꾸거나 지울지는 확인 못 했어요.',
  'too-long': '명령이 너무 길어 끝까지 확인 못 했어요. 파일을 지우거나 밖으로 보낼 수도 있어요.',
};

const PROGRAM = { node: '자바스크립트', nodejs: '자바스크립트', ruby: '루비', php: 'PHP', perl: '펄', lua: '루아', rscript: 'R' };
function code(name, line) {
  const language = /^(?:py|python[\d.]*w?|pypy[\d.]*)$/.test(name) ? '파이썬' : Object.hasOwn(PROGRAM, name) ? PROGRAM[name] : '';
  // For display only. Keep the rules for retrying a command with another Python unchanged.
  const source = language === '파이썬' && line && plainRun(line.replace(
    /^\s*(?:&\s*)?(?:"[^"\r\n]*[\\/](?:py|python3?)(?:\.exe)?"|(?:py|python3?)\.exe)(?= )/i, 'python'))?.code;
  const observed = {};
  const read = source && readsOnly(source, observed) && observed.file;
  const known = read ? '파일을 읽는 부분이 있어요. ' : '';
  return `${language ? language + ' ' : ''}코드를 실행해요. ${known}파일을 지우거나 밖으로 보낼지는 확인 못 했어요.`;
}

function loss(reason) {
  if (reason.includes('컴퓨터를 끄거나')) return '컴퓨터를 끄거나 다시 시작해요. 저장하지 않은 작업은 사라질 수 있어요.';
  if (reason.includes('예약 작업') || /\((?:schtasks|unregister-scheduledtask)/.test(reason)) return '예약해 둔 작업을 모두 지울 수 있어요.';
  if (reason.includes('사진 정보')) return '사진 정보를 바꾸면서 원본을 남기지 않거나 원본 사본을 지우려고 해요.';
  if (reason.includes('clear-recyclebin')) return '휴지통을 비워 안에 있는 파일을 지우려고 해요.';
  if (/\((?:tmutil|restic|borg|vssadmin|wbadmin|wmic)/.test(reason)) return '복구할 때 쓰는 백업이나 기록을 지우려고 해요.';
  if (/\((?:userdel|deluser)/.test(reason)) return '사용자 계정과 개인 파일을 함께 지울 수 있어요.';
  if (/\((?:gpg|gpg2) /.test(reason)) return '암호를 풀 때 쓰는 개인 열쇠를 지우려고 해요.';
  if (/\((?:clear-eventlog|wevtutil)/.test(reason)) return '컴퓨터에 남은 작업 기록을 지우려고 해요.';
  if (/\((?:vagrant|remove-vm|wsl)/.test(reason)) return '가상 컴퓨터와 그 안의 파일을 지울 수 있어요.';
  if (/디스크|저장소 풀|fsutil/.test(reason)) return '저장 장치나 파일에 있는 자료를 지울 수 있어요.';
  if (/레지스트리|\((?:defaults|remove-itemproperty|rp|setx)\b/.test(reason)) return '컴퓨터에 저장된 설정을 지우거나 바꾸려고 해요.';
  return '되돌릴 수 없는 변경을 하려고 해요. 변경 범위는 확인 못 했어요.';
}

const TARGET = new Set(['delete-root', 'delete-outside', 'delete-workspace', 'delete-vcs', 'delete-protected', 'delete-unsaved', 'overwrite-unsaved', 'overwrite-protected', 'write-ssh', 'publish', 'send-out']);

function opaque(reason) {
  if (reason.includes('방금 쓴 파일')) return '방금 만든 파일을 실행해요. 파일에 든 명령이 무엇을 할지 확인 못 했어요.';
  if (reason.includes('인코딩')) return '다른 형식으로 바꿔 적은 명령을 실행해요. 명령의 내용은 확인 못 했어요.';
  if (reason.includes('닫히지')) return '따옴표나 괄호가 닫히지 않아 어디까지 실행되는지 확인 못 했어요.';
  if (reason.includes('변수')) return '실행할 때 명령이 정해져요. 실제로 어떤 명령이 실행될지 확인 못 했어요.';
  if (reason.includes('다시 읽어')) return '글을 명령으로 바꿔 실행해요. 어떤 명령이 실행될지는 확인 못 했어요.';
  if (reason.includes('메서드')) return '명령의 일부를 실행할 때 계산해요. 어떤 값이 들어갈지는 확인 못 했어요.';
  if (reason.includes('꼴 따옴표')) return '따옴표 안의 글이 실제로 어떤 명령이 될지 확인 못 했어요.';
  if (reason.includes('치환')) return '한 명령의 결과를 다른 명령에 넣어요. 어떤 값이 들어갈지는 확인 못 했어요.';
  if (reason.includes('git 설정')) return 'Git 설정에 적힌 명령을 실행해요. 무엇을 바꿀지는 확인 못 했어요.';
  if (reason.includes('파일을 쓸 수 있다')) return '글을 처리하면서 파일을 쓰거나 다른 명령을 실행할 수 있어요. 어디까지 바꿀지는 확인 못 했어요.';
  return '여러 부분을 합쳐 실행하는 명령이에요. 무엇을 바꾸거나 지울지는 확인 못 했어요.';
}

export function risk({ rule, reason, command, program, decision, inner, also }, line) {
  const first = also ? reason.split('. 그리고 ', 1)[0] : reason;
  let action = ACTION[rule];
  if (inner) action = `다른 명령 안에 다음 작업이 들어 있어요. ${risk(inner)}`;
  if (rule === 'inline-code') action = first.startsWith('사진마다') ? '사진마다 코드를 실행해요. 파일을 지우거나 다른 프로그램을 실행할 수 있어요.' : code(program ?? commandName(command.split(' ', 1)[0]), line);
  if (rule === 'irreversible') action = loss(first);
  if (rule === 'opaque-command') action = opaque(first);
  if (rule === 'recursive-perms') action = decision === 'deny' ? '드라이브나 개인 폴더 전체의 접근 권한을 바꾸려고 해요.' : '작업 폴더 밖의 파일을 누가 읽고 바꿀 수 있는지 한꺼번에 바꾸려고 해요.';
  if (rule === 'pipe-to-shell') action = `${first.includes('내려받은') ? '내려받은' : '다른 프로그램에서 받은'} 내용을 바로 실행해요. 파일을 지우거나 밖으로 보낼지는 확인 못 했어요.`;
  if ((rule === 'delete-unsaved' || rule === 'overwrite-unsaved') && first.includes('확인하지 못')) {
    action = `파일을 ${rule === 'delete-unsaved' ? '지우' : '덮어쓰'}려고 해요. 지금 내용을 복구할 수 있는지 확인 못 했어요.`;
  }
  if (rule === 'delete-workspace' && first.startsWith('추적')) action = 'Git이 관리하는 파일을 모두 지우려고 해요.';
  if (rule === 'delete-outside' && first.startsWith('이름을')) action = '작업 폴더 밖이나 보호 폴더에서 삭제하려고 해요. 지울 파일은 확인 못 했어요.';
  if (rule === 'delete-plugin' || rule === 'unread-root') {
    const target = first.split(': ')[1]?.split(/\. 폴더| — /)[0];
    if (rule === 'delete-plugin' && target) {
      const name = /^[\w.@-]+$/.test(target) ? target : /^[\p{L}\p{N}_.@ -]+$/u.test(target) ? '"' + target + '"' : '<이름>';
      action += ' 등록까지 지우려면 agy plugin uninstall ' + name;
    } else if (target) action += ` (${target})`;
  }
  if (TARGET.has(rule) && first.includes(': ')) action += ` (${first.slice(first.indexOf(': ') + 2)})`;
  if (also) action += ` ${risk({ ...also, also: undefined })}`;
  return action ?? '무엇을 바꾸거나 지울지 확인 못 했어요.';
}

const OUTSIDE = new Set(['git-push-force', 'remote-destroy', 'sql-destroy', 'irreversible', 'delete-outside', 'delete-root', 'delete-plugin', 'write-ssh', 'recursive-perms', 'outsideWorkspace']);
export function recoveryRule(found) {
  if (found.also) return 'external';
  if (!found.inner) return found.rule;
  const inner = recoveryRule(found.inner);
  return OUTSIDE.has(inner) || ['publish', 'send-out', 'external'].includes(inner) ? inner : 'wrapped-delete';
}
function recovery(guard, picture) {
  if (guard === 'outsideWorkspace') return '프로젝트 밖은 되돌릴 수 없어요.';
  if (guard === 'pendingMask' && picture === null) return '개인정보를 가린 표가 아직 남아 있다는 경고 때문에 사본을 만들지 못했어요.';
  if (guard === 'commitSecrets') return '밖으로 보낸 값은 사본으로 되돌릴 수 없어요. 진행하기 전에 바뀐 줄을 확인하세요.';
  if (guard === 'undo') return '목록에서 복구할 수 없다고 표시한 항목을 빼면 다시 되돌릴 수 있어요.';
  if (guard === 'rollback') return '되돌리기 전에 따로 저장한 파일은 다시 복구할 수 있어요.';
  if (guard === 'read') return '한번 읽은 자료는 읽기 전으로 되돌릴 수 없어요.';
  if (guard === 'external') {
    if (picture === undefined) return '작업 폴더의 사본으로는 외부로 보낸 내용을 되돌릴 수 없어요.';
    const saved = picture ? '사본에 담긴 파일만 /lz undo로 되돌릴 수 있어요.' : '이번에는 사본을 만들지 못했어요.';
    return `${saved} 외부로 보낸 내용은 되돌릴 수 없어요.`;
  }
  if (guard === 'wrapped-delete') return '다른 컴퓨터나 작업 폴더 밖에서 바뀐 내용은 이 폴더의 사본으로 되돌릴 수 없어요.';
  if (guard === 'publish' || guard === 'send-out') return '이미 다른 사람이 받은 자료는 되돌릴 수 없어요.';
  if (OUTSIDE.has(guard)) return '작업 폴더의 사본으로는 이 작업을 되돌릴 수 없어요.';
  if (guard === 'delete-workspace' && picture) return '사본에 담긴 파일은 /lz undo로 복구할 수 있지만, 작업 폴더까지 사라지면 복구하지 못할 수 있어요.';
  if (picture) {
    const partial = picture.unkept.length || picture.roots.some(root => root.left.length);
    const limit = partial ? '일부 파일은 사본에서 빠졌어요.' : picture.astray ? '폴더 밖으로 연결된 파일은 제외돼요.' : '작업 폴더의 사본을 만들었어요.';
    return `${limit} 사본에 담긴 파일만 /lz undo로 되돌릴 수 있어요.`;
  }
  if (picture === null) return '이번에는 사본을 만들지 못했어요. 변경 내용을 잃을 수 있어요.';
  return '되돌릴 수 있는지 확인 못 했어요.';
}

export function message(action, guard, picture, blocked) {
  const ask = '안티그래비티에게 “이 명령이 뭐야?”라고 물어보세요.';
  const line = oneLine(action);
  if (blocked) return `${line}\n실행을 막았어요. 이 명령으로 바뀐 내용은 없어요.\n이유를 모르겠으면 ${ask}`;
  return `${line}\n${recovery(guard, picture)}\n모르겠으면 거절을 누르고 ${ask}`;
}
