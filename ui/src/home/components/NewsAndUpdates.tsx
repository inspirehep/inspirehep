import { Row, Col, Card, Space } from 'antd';
import useAxios from 'axios-hooks';
import Icon, { XOutlined } from '@ant-design/icons';
import SanitizedHTML from '../../common/components/SanitizedHTML';

import Loading from '../../common/components/Loading';
import ExternalLink from '../../common/components/ExternalLink';
import ContentBox from '../../common/components/ContentBox';
import {
  BLOG_URL,
  INSPIRE_BLUESKY_ACCOUNT,
  INSPIRE_TWITTER_ACCOUNT,
} from '../../common/constants';
import LinkWithTargetBlank from '../../common/components/LinkWithTargetBlank';
import blueskyFilledLogo from '../../common/assets/bluesky-filled.svg?react';

interface Post {
  id: string;
  link: string;
  title: {
    rendered: string;
  };
  excerpt: {
    rendered: string;
  };
  date: string;
}

const MOST_RECENT_BLOG_POSTS_URL = `${BLOG_URL}/wp-json/wp/v2/posts?per_page=3`;
const BLOG_REQUEST_TIMEOUT_MS = 10000;

function renderBlogPost(post: Post) {
  return (
    <Row justify="center">
      <Col sm={24} lg={14} className="mb2 __ContentBox__">
        <ExternalLink href={post.link}>
          <Card>
            <div className="pa2">
              <div className="flex flex-nowrap">
                <div className="flex-grow-1">
                  <span className="result-item-title">
                    <SanitizedHTML html={post.title.rendered} />
                  </span>
                </div>
              </div>
              <div className="mt1">
                <SanitizedHTML html={post.excerpt.rendered} />
              </div>
              <span className="db pt1 tr o-60">
                {new Date(post.date).toLocaleDateString()}
              </span>
            </div>
          </Card>
        </ExternalLink>
      </Col>
    </Row>
  );
}

const NewsAndUpdates = () => {
  const [{ data, loading }] = useAxios({
    url: MOST_RECENT_BLOG_POSTS_URL,
    timeout: BLOG_REQUEST_TIMEOUT_MS,
  });

  return (
    <>
      <Row justify="center" className="__NewsAndUpdates__">
        <Col>
          <ContentBox className="container">
            {loading ? (
              <Loading />
            ) : data ? (
              data.map((post: Post) => (
                <div data-testid="news-post" key={post.id}>
                  {renderBlogPost(post)}
                </div>
              ))
            ) : (
              <span>No new updates</span>
            )}
          </ContentBox>
        </Col>
      </Row>
      <Row justify="center">
        <Col>
          <ExternalLink
            className="db tc f5 mt4"
            href="https://blog.inspirehep.net/"
          >
            View all
          </ExternalLink>
        </Col>
      </Row>
      <Row justify="center">
        <Col className="mt5">
          <Space size="middle">
            Follow us on
            <LinkWithTargetBlank href={INSPIRE_BLUESKY_ACCOUNT}>
              <Icon
                component={blueskyFilledLogo}
                style={{ fontSize: '25px' }}
              />
            </LinkWithTargetBlank>
            •
            <LinkWithTargetBlank href={INSPIRE_TWITTER_ACCOUNT}>
              <XOutlined style={{ fontSize: '24px', color: 'black' }} />
            </LinkWithTargetBlank>
          </Space>
        </Col>
      </Row>
    </>
  );
};

export default NewsAndUpdates;
