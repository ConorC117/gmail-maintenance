/*
 * ============================================================
 * Automatic read-status lifecycle
 * ============================================================
 *
 * Rules may optionally define readAfterDays.
 *
 *   Omitted or null:
 *     Do not automatically change read status.
 *
 *   0:
 *     Mark matching unread messages as read on the next run.
 *
 *   Positive integer:
 *     Mark matching unread messages as read once they reach
 *     the configured age.
 *
 * This stage operates on individual Gmail messages through
 * the Advanced Gmail API. It does not archive messages, delete
 * messages, or mark an entire conversation as read.
 */

const READ_BATCH_SIZE = 100;
const READ_MAX_MESSAGES_PER_RULE = 500;


/*
 * Marks unread messages as read according to optional
 * per-rule readAfterDays settings.
 *
 * Gmail.Users.Messages.list() returns individual message IDs,
 * unlike GmailApp.search(), which returns threads. This avoids
 * changing the read status of unrelated messages in the same
 * conversation.
 *
 * Processing is bounded per rule and per execution. If more
 * than READ_MAX_MESSAGES_PER_RULE messages qualify, later
 * scheduled runs continue processing the remaining unread
 * messages.
 *
 * Rules with knownFormats only process messages matching one
 * of those formats. Rules without knownFormats use the base
 * rule query.
 */
function markOldMessagesAsRead() {
  let totalMarkedRead = 0;

  for (const rule of RULES) {
    if (
      rule.readAfterDays === undefined ||
      rule.readAfterDays === null
    ) {
      continue;
    }

    if (
      !Number.isInteger(rule.readAfterDays) ||
      rule.readAfterDays < 0
    ) {
      console.error(
        `${rule.name}: invalid readAfterDays value "` +
        `${rule.readAfterDays}". Expected a non-negative integer.`
      );
      continue;
    }

    try {
      const ageQuery =
        rule.readAfterDays === 0
          ? ""
          : `older_than:${rule.readAfterDays}d`;

      const formatQueries =
        rule.knownFormats
          ? rule.knownFormats.map(
              format =>
                `${rule.query} ${format.query}`.trim()
            )
          : [rule.query];

      const messageIds = new Set();

      for (const formatQuery of formatQueries) {
        let pageToken = null;

        while (
          messageIds.size <
          READ_MAX_MESSAGES_PER_RULE
        ) {
          const remaining =
            READ_MAX_MESSAGES_PER_RULE -
            messageIds.size;

          const query = [
            formatQuery,
            "is:unread",
            ageQuery,
            "-in:trash"
          ]
            .filter(Boolean)
            .join(" ");

          const options = {
            q: query,
            maxResults: Math.min(
              READ_BATCH_SIZE,
              remaining
            )
          };

          if (pageToken) {
            options.pageToken = pageToken;
          }

          const response =
            Gmail.Users.Messages.list(
              "me",
              options
            );

          for (
            const message of
            response.messages || []
          ) {
            messageIds.add(message.id);

            if (
              messageIds.size >=
              READ_MAX_MESSAGES_PER_RULE
            ) {
              break;
            }
          }

          pageToken =
            response.nextPageToken || null;

          if (
            !pageToken ||
            !response.messages ||
            response.messages.length === 0
          ) {
            break;
          }
        }

        if (
          messageIds.size >=
          READ_MAX_MESSAGES_PER_RULE
        ) {
          break;
        }
      }

      const ids = Array.from(messageIds);

      for (
        let i = 0;
        i < ids.length;
        i += READ_BATCH_SIZE
      ) {
        const batch =
          ids.slice(
            i,
            i + READ_BATCH_SIZE
          );

        Gmail.Users.Messages.batchModify(
          {
            ids: batch,
            removeLabelIds: ["UNREAD"]
          },
          "me"
        );
      }

      totalMarkedRead += ids.length;

      console.log(
        `${rule.name}: ${ids.length} messages marked as read.`
      );
    } catch (error) {
      console.error(
        `${rule.name}: failed to mark messages as read: ` +
        `${error.stack || error}`
      );
    }
  }

  console.log(
    `Read-status cleanup complete: ${totalMarkedRead} messages marked as read.`
  );
}
