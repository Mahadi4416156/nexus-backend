const express = require('express');
const router = express.Router();
const Comment = require('./Comment');
const Post = require('./Post');
const { protect, optionalAuth } = require('./auth');

// ─── GET /api/comments/post/:postId ───────────────────────────────────────────
router.get('/post/:postId', optionalAuth, async (req, res) => {
  try {
    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip  = (page - 1) * limit;

    // Only fetch top-level comments (no parent)
    const comments = await Comment.find({ post: req.params.postId, parentComment: null })
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit)
      .populate('author', '_id username displayName avatar')
      .lean();

    const userId = req.user?._id?.toString();
    const enriched = comments.map((c) => ({
      ...c,
      likeCount: c.likes.length,
      isLiked: userId ? c.likes.map(String).includes(userId) : false,
    }));

    const total = await Comment.countDocuments({ post: req.params.postId, parentComment: null });

    res.json({
      success: true,
      comments: enriched,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── POST /api/comments/post/:postId ──────────────────────────────────────────
router.post('/post/:postId', protect, async (req, res) => {
  try {
    const { content, parentComment } = req.body;

    if (!content?.trim()) {
      return res.status(422).json({ success: false, message: 'Comment content is required' });
    }
    if (content.length > 500) {
      return res.status(422).json({ success: false, message: 'Comment too long (max 500 chars)' });
    }

    const post = await Post.findById(req.params.postId);
    if (!post) return res.status(404).json({ success: false, message: 'Post not found' });

    const comment = await Comment.create({
      post:          req.params.postId,
      author:        req.user._id,
      content:       content.trim(),
      parentComment: parentComment || null,
    });

    // If it's a reply, add to parent's replies array
    if (parentComment) {
      await Comment.findByIdAndUpdate(parentComment, { $push: { replies: comment._id } });
    }

    // Increment post comment count
    await Post.findByIdAndUpdate(req.params.postId, { $inc: { commentsCount: 1 } });

    await comment.populate('author', '_id username displayName avatar');

    res.status(201).json({ success: true, comment });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── DELETE /api/comments/:id ──────────────────────────────────────────────────
router.delete('/:id', protect, async (req, res) => {
  try {
    const comment = await Comment.findById(req.params.id);
    if (!comment) return res.status(404).json({ success: false, message: 'Comment not found' });

    if (comment.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    await Post.findByIdAndUpdate(comment.post, { $inc: { commentsCount: -1 } });
    await comment.deleteOne();

    res.json({ success: true, message: 'Comment deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── POST /api/comments/:id/like ──────────────────────────────────────────────
router.post('/:id/like', protect, async (req, res) => {
  try {
    const comment = await Comment.findById(req.params.id);
    if (!comment) return res.status(404).json({ success: false, message: 'Comment not found' });

    const userId  = req.user._id;
    const isLiked = comment.likes.includes(userId);

    if (isLiked) {
      comment.likes.pull(userId);
    } else {
      comment.likes.addToSet(userId);
    }
    await comment.save();

    res.json({ success: true, isLiked: !isLiked, likeCount: comment.likes.length });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
