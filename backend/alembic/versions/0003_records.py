"""对局记录与用户统计表。

Revision ID: 0003_records
Revises: 0002_games
Create Date: 2026-12-11
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003_records"
down_revision: Union[str, None] = "0002_games"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "game_results",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("game_slug", sa.String(length=40), nullable=False),
        sa.Column("game_name", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("room_id", sa.String(length=12), nullable=False, server_default=""),
        sa.Column("result", sa.String(length=16), nullable=False, server_default="lose"),
        sa.Column("score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("duration_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        mysql_charset="utf8mb4",
        mysql_collate="utf8mb4_0900_ai_ci",
    )
    op.create_index("ix_game_results_user_id", "game_results", ["user_id"])
    op.create_index("ix_game_results_game_slug", "game_results", ["game_slug"])
    op.create_index("ix_game_results_created_at", "game_results", ["created_at"])

    op.create_table(
        "user_stats",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("games_played", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("wins", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
        mysql_charset="utf8mb4",
        mysql_collate="utf8mb4_0900_ai_ci",
    )


def downgrade() -> None:
    op.drop_table("user_stats")
    op.drop_index("ix_game_results_created_at", table_name="game_results")
    op.drop_index("ix_game_results_game_slug", table_name="game_results")
    op.drop_index("ix_game_results_user_id", table_name="game_results")
    op.drop_table("game_results")
