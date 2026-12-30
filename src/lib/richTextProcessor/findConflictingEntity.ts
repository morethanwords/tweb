import {PASS_CONFLICTING_ENTITIES, PASS_SINGLE_CONFLICTING_ENTITIES, PASS_SINGLE_CONFLICTING_ENTITIES_WITH_QUOTE, SINGLE_ENTITIES} from '.';
import {MessageEntity} from '@layer';
import {lowerBound} from '@helpers/array/lowerBound';
import isEntityIntersecting from '@lib/richTextProcessor/isEntityIntersecting';

/** Desktop also looks for links and timestamps inside ordinary and collapsed quotes. */
function isInsideQuoteAllowed(currentType: MessageEntity['_'], newEntity: MessageEntity) {
  return currentType === 'messageEntityBlockquote' && (newEntity._ === 'messageEntityTimestamp' || newEntity._ === 'messageEntityUrl');
}

function isQuoteException(newEntity: MessageEntity, singleType: MessageEntity['_'] | undefined) {
  return newEntity._ === 'messageEntityBlockquote' && singleType !== undefined && PASS_SINGLE_CONFLICTING_ENTITIES_WITH_QUOTE.has(singleType);
}

function isConflictingType(currentType: MessageEntity['_'], newEntity: MessageEntity, quoteException: boolean) {
  return newEntity._ === currentType ||
    (
      !PASS_CONFLICTING_ENTITIES.has(newEntity._) &&
      !PASS_CONFLICTING_ENTITIES.has(currentType) &&
      !quoteException &&
      !isInsideQuoteAllowed(currentType, newEntity)
    );
}

export default function findConflictingEntity(
  currentEntities: MessageEntity[],
  newEntity: MessageEntity,
  isInsertingSingleEntity = SINGLE_ENTITIES.has(newEntity._)
) {
  if(isInsertingSingleEntity) {
    return currentEntities.find((currentEntity) => {
      return isEntityIntersecting(currentEntity, newEntity);
    });
  }

  let singleStart = -1, singleEnd = -1, singleType: MessageEntity['_'] | undefined;
  return currentEntities.find((currentEntity) => {
    const {offset, length} = currentEntity;
    if(SINGLE_ENTITIES.has(currentEntity._) && offset !== undefined && length !== undefined) {
      singleStart = offset;
      singleEnd = singleStart + length;
      singleType = currentEntity._;
    }

    const quoteException = isQuoteException(newEntity, singleType);

    if(singleStart !== -1 && newEntity.offset !== undefined) {
      if(
        newEntity.offset >= singleStart &&
        newEntity.offset < singleEnd &&
        !PASS_SINGLE_CONFLICTING_ENTITIES.has(newEntity._) &&
        !quoteException
      ) {
        return true;
      }
    }

    if(!isConflictingType(currentEntity._, newEntity, quoteException)) {
      return false;
    }

    if(
      offset === undefined ||
      length === undefined ||
      newEntity.offset === undefined ||
      newEntity.length === undefined
    ) {
      return false;
    }

    const isConflictingOffset = newEntity.offset >= offset &&
      (newEntity.length + newEntity.offset) <= (length + offset);

    return isConflictingOffset;
  });
}

type EntityReach = {offsets: number[], furthestEnds: number[]};
type PositionedEntity = MessageEntity & {offset: number, length: number};

function hasSpan(entity: MessageEntity): entity is PositionedEntity {
  return typeof(entity.offset) === 'number' && typeof(entity.length) === 'number' && Number.isFinite(entity.offset + entity.length);
}

function createEntityReach(entities: MessageEntity[]): EntityReach {
  // * one without a length conflicts with nothing in `findConflictingEntity` either
  const sorted = entities.filter(hasSpan)
  .sort((a, b) => a.offset - b.offset);
  const offsets: number[] = new Array(sorted.length);
  const furthestEnds: number[] = new Array(sorted.length);
  let furthestEnd = -Infinity;
  sorted.forEach((entity, index) => {
    offsets[index] = entity.offset;
    furthestEnds[index] = furthestEnd = Math.max(furthestEnd, entity.offset + entity.length);
  });
  return {offsets, furthestEnds};
}

function hasEntitySpanning(reach: EntityReach, start: number, orAtStart: boolean, end: number, orAtEnd: boolean) {
  const {offsets, furthestEnds} = reach;
  // * offsets are whole numbers: at most `start` is less than the next one
  const count = lowerBound(0, offsets.length - 1, orAtStart ? start + 1 : start, (index) => offsets[index]);
  if(!count) return false;
  const furthestEnd = furthestEnds[count - 1];
  return furthestEnd > end || (orAtEnd && furthestEnd === end);
}

/** `findConflictingEntity` for many new entities against the same current ones, each in logarithmic time: a message's entities can be thousands */
export function createEntityConflictCheck(currentEntities: MessageEntity[]) {
  let all: EntityReach | undefined, singles: EntityReach | undefined;
  const byNewType = new Map<MessageEntity['_'], EntityReach>();

  return (newEntity: MessageEntity) => {
    // * whether a quote conflicts depends on the order of the entities before it: none of them come from the text
    if(newEntity._ === 'messageEntityBlockquote') {
      return !!findConflictingEntity(currentEntities, newEntity);
    }

    const start = newEntity.offset;
    if(start === undefined) return false;
    if(SINGLE_ENTITIES.has(newEntity._)) {
      if(newEntity.length === undefined) return false;
      all ??= createEntityReach(currentEntities);
      return hasEntitySpanning(all, start + newEntity.length, false, start, false);
    }

    if(!PASS_SINGLE_CONFLICTING_ENTITIES.has(newEntity._)) {
      singles ??= createEntityReach(currentEntities.filter((entity) => SINGLE_ENTITIES.has(entity._)));
      if(hasEntitySpanning(singles, start, true, start, false)) return true;
    }

    if(newEntity.length === undefined) return false;
    const end = start + newEntity.length;

    let conflicting = byNewType.get(newEntity._);
    if(!conflicting) {
      byNewType.set(newEntity._, conflicting = createEntityReach(currentEntities.filter((entity) => {
        return isConflictingType(entity._, newEntity, false);
      })));
    }

    return hasEntitySpanning(conflicting, start, true, end, true);
  };
}
